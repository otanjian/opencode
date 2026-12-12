import { RsmSync } from "@opencode/schema/rsm-sync"
import { Match, Option, Schema } from "effect"
import { readRuntimeInstance, sendSyncBatch } from "./client"
import { openSyncReader } from "./sync-reader"
import { scheduled, transition, view, type Event, type State, type Target } from "./sync-machine"

const decode = Schema.decodeUnknownOption(RsmSync.Receipt)

class SyncFailure extends Error {
  constructor(
    readonly code: RsmSync.Failure,
    readonly retryAfter?: number,
  ) {
    super(code)
  }
}

export function createChatSync(options: {
  command: () => Promise<readonly string[]>
  sources: (identity: RsmSync.Identity) => Promise<readonly string[]>
  changed: () => void
  expired: () => void
}) {
  let state: State = { status: "stopped", attempt: 0 }
  let timer: ReturnType<typeof setTimeout> | undefined
  let controller = new AbortController()

  function dispatch(event: Event) {
    const next = transition(state, event)

    if (state !== next) {
      state = next
      options.changed()
    }

    // Host timers may fire before retryAt; keep the next poll scheduled even when the state does not advance.
    clearTimeout(timer)
    const at = scheduled(state)

    if (at !== undefined) timer = setTimeout(poll, Math.max(0, at - Date.now()))
  }

  async function poll() {
    dispatch({ type: "poll", now: Date.now() })

    if (state.status !== "syncing") return
    const current = state
    const signal = controller.signal
    const opened = new Set(current.opened)
    let pending = 0
    let lastSuccess = current.lastSuccess

    try {
      const instance = await readRuntimeInstance(current.target.origin, current.target.token, signal)
      signal.throwIfAborted()

      if (instance.status !== "ready")
        throw new SyncFailure(
          Match.value(instance.status).pipe(
            Match.when("expired", () => "expired" as const),
            Match.when("failed", () => "network" as const),
            Match.orElse(() => "unavailable" as const),
          ),
        )

      const identity: RsmSync.Identity = {
        origin: current.target.origin,
        user_id: current.target.user_id,
        tenant_id: current.target.tenant_id,
        instance_id: instance.instanceId,
      }

      const files = await options.sources(identity)
      const command = await options.command()

      for (const file of files) {
        signal.throwIfAborted()

        const reader = await openSyncReader({ file, identity, reconcile: !opened.has(file), command, signal }).catch(
          () => {
            throw new SyncFailure("source")
          },
        )

        try {
          opened.add(file)
          const batch = await reader.read()
          pending += batch.pending

          if (!batch.sessions.length) continue
          const sessions = batch.sessions.slice()

          const body = () => ({
            protocol_version: 1 as const,
            instance_id: identity.instance_id,
            source_id: reader.source_id,
            sessions,
          })

          while (sessions.length > 1 && Buffer.byteLength(JSON.stringify(body())) > RsmSync.maxBytes) sessions.pop()

          if (Buffer.byteLength(JSON.stringify(body())) > RsmSync.maxBytes) throw new SyncFailure("oversize")

          for (;;) {
            const response = await sendSyncBatch(
              current.target.origin,
              current.target.token,
              identity.tenant_id,
              body(),
              signal,
            ).catch(() => {
              throw new SyncFailure("network")
            })

            signal.throwIfAborted()

            if (response.status === 413 && sessions.length > 1) {
              sessions.splice(Math.ceil(sessions.length / 2))
              continue
            }

            if (response.status === 401) throw new SyncFailure("expired")

            if (response.status === 403) throw new SyncFailure("forbidden")

            if (response.status === 404 || response.status === 405) throw new SyncFailure("unavailable")

            if (response.status === 413) throw new SyncFailure("oversize")

            if (response.status === 429) {
              const value = response.headers.get("Retry-After") ?? ""
              const delay = /^\d+$/.test(value) ? Number(value) * 1000 : Date.parse(value) - Date.now()
              throw new SyncFailure("limited", Number.isFinite(delay) ? Math.max(0, delay) : undefined)
            }

            if (response.status === 503) {
              const failure = Schema.decodeUnknownOption(Schema.Struct({ code: Schema.String }))(
                await response.json().catch(() => undefined),
              )

              if (Option.isSome(failure) && failure.value.code === "feature_unavailable")
                throw new SyncFailure("unavailable")
              throw new SyncFailure("network")
            }

            if (response.status >= 500) throw new SyncFailure("network")

            if (response.status !== 200) throw new SyncFailure("invalid")
            const receipt = decode(await response.json().catch(() => undefined))

            if (
              Option.isNone(receipt) ||
              receipt.value.data.source_id !== reader.source_id ||
              receipt.value.data.accepted.length !== sessions.length ||
              new Set(receipt.value.data.accepted.map((item) => item.session_id)).size !== sessions.length ||
              receipt.value.data.accepted.some(
                (item) =>
                  !sessions.some((sent) => sent.session_id === item.session_id && sent.revision === item.revision),
              )
            )
              throw new SyncFailure("invalid")
            signal.throwIfAborted()
            await reader.ack(receipt.value.data.accepted)
            pending -= sessions.length
            lastSuccess = Date.now()
            break
          }
        } finally {
          reader.close()
        }
      }

      dispatch({ type: "done", attempt: current.attempt, pending, opened: [...opened], now: Date.now(), lastSuccess })
    } catch (error) {
      if (signal.aborted) return
      const failure = error instanceof SyncFailure ? error : new SyncFailure("source")
      dispatch({
        type: "failed",
        attempt: current.attempt,
        pending,
        opened: [...opened],
        now: Date.now(),
        failure: failure.code,
        retryAfter: failure.retryAfter,
        lastSuccess,
      })

      if (failure.code === "expired") options.expired()
    }
  }

  return {
    status: () => view(state),
    connect(target: Target) {
      controller.abort()
      controller = new AbortController()
      dispatch({ type: "connect", target })
    },
    stop() {
      controller.abort()
      dispatch({ type: "stop" })
    },
  }
}
