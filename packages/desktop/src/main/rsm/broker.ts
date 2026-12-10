import type { RsmIntent } from "@opencode/schema/rsm-runtime"
import { randomBytes, timingSafeEqual } from "node:crypto"
import * as http from "node:http"
import type { AddressInfo } from "node:net"
import type { RsmAgentRequest, RsmAgentResult, RsmError, RsmStatus, RsmWorkbench } from "../../shared/ipc-rpc/rsm"
import { nativeT } from "../native/translations"
import {
  AUTHORIZE_TIMEOUT_MS,
  authorizeURL,
  createPKCE,
  createState,
  exchangeCode,
  readAccount,
  readAgentAvatar,
  readPermissions,
  readWorkbench,
  readRuntimeInstance,
  authorizeAgentLaunch,
  readAgentManifest,
  type RuntimeManifest,
  readSkillPackage,
  type SkillPackage,
  revokeSession,
} from "./client"
import { initialState, snapshot, transition, type Command, type Event } from "./machine"
import { enterpriseEnabled, parseEnterpriseOrigin, resolveEnterpriseClientID, resolveEnterpriseOrigin } from "./mode"

/** The loopback host the redirect must come back to; the literal address keeps `localhost` resolution out of it. */
const LOOPBACK_HOST = "127.0.0.1"

import type { createAgentInstallations } from "./installations"

export type RsmBrokerOptions = {
  /** The runtime acknowledges only durable activations and revalidates a binding on launch. */
  readonly runtime?: (
    request: RsmAgentRequest,
    manifest: RuntimeManifest,
    signal: AbortSignal,
    authorize: (intent: RsmIntent) => Promise<boolean>,
    getPackage: (skill: RuntimeManifest["skills"][number]) => Promise<SkillPackage>,
  ) => Promise<RsmAgentResult>
  readonly endpoints?: () => NonNullable<RsmStatus["runtimes"]>
  readonly installations?: ReturnType<typeof createAgentInstallations>
  /** Open the system browser. Rejects when no browser could be launched, which ends the attempt. */
  readonly openExternal: (url: string) => Promise<void>
  /** Every new snapshot, for the windows; the caller decides how to reach them. */
  readonly onChange: (status: RsmStatus) => void
  /** How long the whole browser round trip may take; the default is the production bound. */
  readonly authorizeTimeoutMs?: number
}

/** A request the renderer may not make in the current state, reported to it by code. */
export class RsmBrokerError extends Error {
  constructor(
    readonly code: RsmError["code"],
    message?: string,
  ) {
    super(message ?? code)
  }
}

type CallbackResult = { readonly code?: string; readonly error?: string }

type Pending = {
  readonly attempt: number
  readonly server: http.Server
  readonly settle: (result: CallbackResult) => void
  readonly timer: ReturnType<typeof setTimeout>
}

/**
 * The account driver: the only place a native Bearer exists.
 *
 * It runs the machine's commands (browser, loopback listener, exchange, account and tenant reads, revocation) and
 * dispatches every result back as an event. A result for an attempt the machine has moved past is dropped, and a
 * token that arrives after its attempt was cancelled is revoked on the origin that issued it instead of published.
 */
export function createRsmBroker(options: RsmBrokerOptions) {
  // The sign-in screen may point the window at another environment before it signs in; nothing else re-aims it.
  let origin = resolveEnterpriseOrigin(process.env)
  const clientId = resolveEnterpriseClientID(process.env)
  let state = initialState(enterpriseEnabled(process.env.OPENCODE_FLAGS, import.meta.env.OPENCODE_RSM_DESKTOP === true))
  let pending: Pending | undefined
  let request: AbortController | undefined

  let agentScope = new AbortController()
  const actions = new Map<string, Promise<RsmAgentResult>>()

  const status = (): RsmStatus => ({
    ...snapshot(state),
    origin,
    runtimes: options.endpoints?.(),
    installed:
      state.status === "signed-in" && state.permission.status === "verified" && state.tenantId
        ? (options.installations?.summaries({ origin, userId: state.account.userId, tenantId: state.tenantId }) ?? [])
        : [],
  })

  const publish = () => options.onChange(status())

  const dispatch = (event: Event) => {
    const next = transition(state, event)

    if (next.state === state) return

    if (state.status === "signed-in") {
      agentScope.abort()
      agentScope = new AbortController()
    }

    state = next.state
    publish()
    next.commands.forEach(execute)
  }

  const execute = (command: Command) => {
    if (command.type === "authorize") void authorize(command.attempt)
    else if (command.type === "cancel-authorization") cancelAuthorization(command.attempt, command.token)
    else if (command.type === "read-account") void loadAccount(command.attempt, command.token)
    else if (command.type === "read-permissions") void loadPermissions(command.attempt, command.token, command.tenantId)
    else void revoke(command.attempt, command.token)
  }

  /** Whether `attempt` is still the attempt the machine is waiting on. */
  const current = (attempt: number) => state.status === "authorizing" && state.attempt === attempt

  const abortRequest = () => {
    request?.abort()
    request = undefined
  }

  const nextSignal = () => {
    abortRequest()
    request = new AbortController()

    return request.signal
  }

  function closePending(attempt: number) {
    const active = pending

    if (!active || active.attempt !== attempt) return

    pending = undefined
    clearTimeout(active.timer)
    active.server.close()
  }

  async function authorize(attempt: number) {
    const { verifier, challenge } = createPKCE()
    const stateToken = createState()
    const callbackPath = `/callback/${randomBytes(12).toString("base64url")}`
    const server = await listen()

    if (!server) {
      dispatch({ type: "authorization.failed", attempt, failure: { code: "authorization-failed" } })

      return
    }

    // The attempt was cancelled while the listener was binding: release the port instead of waiting for the timeout.
    if (!current(attempt)) {
      server.close()

      return
    }

    // SAFETY: `listen(0, ...)` bound a TCP socket, so the server address is an AddressInfo rather than a pipe name.
    const port = (server.address() as AddressInfo).port
    const redirectUri = `http://${LOOPBACK_HOST}:${port}${callbackPath}`
    const url = authorizeURL({ origin, clientId, redirectUri, state: stateToken, challenge })

    const result = await new Promise<CallbackResult>((resolve) => {
      let settled = false

      const finish = (value: CallbackResult) => {
        if (settled) return
        settled = true
        resolve(value)
      }

      pending = {
        attempt,
        server,
        settle: finish,
        timer: setTimeout(() => finish({ error: "timeout" }), options.authorizeTimeoutMs ?? AUTHORIZE_TIMEOUT_MS),
      }

      server.on("request", (request, response) => {
        const url = new URL(request.url ?? "/", `http://${LOOPBACK_HOST}`)

        if (request.method !== "GET" || url.pathname !== callbackPath) {
          response.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" })
          response.end()

          return
        }

        if (!sameState(url.searchParams.get("state") ?? "", stateToken)) {
          response.writeHead(400, { "Content-Type": "text/html; charset=utf-8" })
          response.end(callbackPage(nativeT("desktop.rsm.callback.mismatch")))

          return
        }

        const code = url.searchParams.get("code") ?? ""
        const error = url.searchParams.get("error") ?? ""
        response.writeHead(200, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" })
        response.end(
          callbackPage(nativeT(error || !code ? "desktop.rsm.callback.cancelled" : "desktop.rsm.callback.complete")),
        )
        finish(error === "access_denied" ? { error: "cancelled" } : error ? { error } : { code })
      })

      void options.openExternal(url).catch(() => finish({ error: "browser-failed" }))
    })

    closePending(attempt)

    if (!current(attempt)) return

    if (result.error === "timeout") {
      dispatch({ type: "authorization.failed", attempt, failure: { code: "authorization-timeout" } })

      return
    }

    if (result.error === "browser-failed" || (!result.code && result.error !== "cancelled")) {
      dispatch({ type: "authorization.failed", attempt, failure: { code: "authorization-failed" } })

      return
    }

    if (!result.code) {
      dispatch({ type: "authorization.failed", attempt, failure: { code: "authorization-cancelled" } })

      return
    }

    const exchanged = await exchangeCode({
      origin,
      code: result.code,
      verifier,
      redirectUri,
      clientId,
      signal: nextSignal(),
    })

    if (!exchanged.ok) {
      dispatch({ type: "authorization.failed", attempt, failure: exchanged.failure })

      return
    }

    // The user cancelled while the code was being exchanged: the late session is revoked on its own origin, never
    // published, and the attempt that replaced it keeps its own state.
    if (!current(attempt)) {
      void revokeSession({ origin, token: exchanged.token })

      return
    }

    dispatch({ type: "authorization.received", attempt, token: exchanged.token })
  }

  function cancelAuthorization(attempt: number, token?: string) {
    abortRequest()
    const active = pending

    if (active?.attempt === attempt) {
      active.settle({ error: "cancelled" })
      closePending(attempt)
    }

    // A token this attempt already exchanged is revoked on the server that issued it.
    if (token) void revokeSession({ origin, token })
  }

  async function loadAccount(attempt: number, token: string) {
    const result = await readAccount({ origin, token, signal: nextSignal() })

    if (!result.ok) {
      dispatch({ type: "account.failed", attempt, failure: result.failure })

      return
    }

    // A signed-in machine reads the account to refresh the tenant list; a login attempt reads it to sign in.
    if (state.status === "signed-in")
      dispatch({ type: "account.refreshed", attempt, account: result.account, tenants: result.tenants })
    else dispatch({ type: "account.received", attempt, account: result.account, tenants: result.tenants })
  }

  async function loadPermissions(attempt: number, token: string, tenantId: string) {
    const result = await readPermissions({ origin, token, tenantId, signal: nextSignal() })

    if (result.ok)
      dispatch({
        type: "permissions.received",
        attempt,
        tenantId,
        permissions: result.permissions,
        authorizationMode: result.authorizationMode,
      })
    else dispatch({ type: "permissions.failed", attempt, tenantId, failure: result.failure })
  }

  async function revoke(attempt: number, token: string) {
    const confirmed = await revokeSession({ origin, token })
    dispatch({ type: "logout.settled", attempt, confirmed })
  }

  function requireSignIn() {
    if (state.status === "disabled") throw new RsmBrokerError("disabled")

    if (state.status !== "signed-in") throw new RsmBrokerError("not-signed-in")
  }

  async function runAgentAction(input: RsmAgentRequest): Promise<RsmAgentResult> {
    if (state.status !== "signed-in") return { status: "expired" }
    const session = state
    const signal = agentScope.signal

    if (
      session.permission.status !== "verified" ||
      input.origin !== origin ||
      session.account.userId !== input.userId ||
      session.tenantId !== input.tenantId
    )
      return { status: "forbidden" }
    const instance = await readRuntimeInstance(origin, session.token, signal)

    if (signal.aborted) return { status: "forbidden" }

    if (instance.status !== "ready") return instance

    if (!options.runtime || !options.installations) return { status: "runtime-missing" }
    const installed = input.action === "launch" ? options.installations.get(input, input.id) : undefined

    if (input.action === "launch" && !installed) return { status: "missing" }

    const resource = installed?.manifest
      ? { status: "ready" as const, manifest: installed.manifest }
      : await readAgentManifest(input, session.token, instance.instanceId, signal)

    if (signal.aborted) return { status: "forbidden" }

    if (resource.status !== "ready") return resource

    const revision = JSON.stringify([instance.instanceId, resource.manifest.manifest_revision])

    if (input.action === "launch") {
      if (installed?.revision !== revision || resource.manifest.instance_id !== instance.instanceId)
        return { status: "changed" }
      const refusal = await authorizeAgentLaunch(input, session.token, resource.manifest, signal)

      if (signal.aborted) return { status: "forbidden" }

      if (refusal) return refusal
    }

    const activate = options.runtime

    const run = (request: RsmAgentRequest) =>
      activate(
        request,
        resource.manifest,
        signal,
        async (intent) =>
          !signal.aborted &&
          !(await authorizeAgentLaunch(input, session.token, resource.manifest, signal, intent)) &&
          !signal.aborted,
        (skill) => readSkillPackage(input, session.token, resource.manifest, skill, signal),
      )

    if (signal.aborted) return { status: "forbidden" }

    if (!installed?.manifest) {
      const saved = await run({ ...input, action: "install" })

      if (signal.aborted) return { status: "forbidden" }

      if (saved.status !== "ready") return saved
      options.installations.save(input, resource.manifest)
      publish()

      if (input.action === "install") return saved
    }

    const result = await run(input)

    if (signal.aborted) return { status: "forbidden" }

    if (result.status === "ready") publish()

    return result
  }

  return {
    status,

    agentAction(input: RsmAgentRequest): Promise<RsmAgentResult> {
      const key = JSON.stringify([state.attempt, input.origin, input.userId, input.tenantId, input.id, input.action])
      const pending = actions.get(key)

      if (pending) return pending

      const session = state

      const result = runAgentAction(input)
        .then((result) => {
          if (result.status === "expired" && state === session && session.status === "signed-in") {
            dispatch({ type: "account.failed", attempt: session.attempt, failure: { code: "session-expired" } })
          }

          return result
        })
        .catch((): RsmAgentResult => ({ status: "failed" }))
        .finally(() => actions.delete(key))

      actions.set(key, result)

      return result
    },

    async listWorkbench(): Promise<RsmWorkbench> {
      if (state.status !== "signed-in") return { status: "expired" }

      if (!state.tenantId || state.permission.status !== "verified") return { status: "forbidden" }
      const session = state
      const result = await readWorkbench(origin, state.token, state.tenantId)

      // A logout or team switch can finish while the directory is being read.
      if (state !== session) return { status: "failed" }

      if (result.status === "expired")
        dispatch({ type: "account.failed", attempt: session.attempt, failure: { code: "session-expired" } })

      if (result.status !== "ready") return result

      const installed =
        options.installations?.list({ origin, userId: session.account.userId, tenantId: session.tenantId! }) ?? {}

      return {
        ...result,
        installed: result.agents.filter((agent) => Object.hasOwn(installed, agent.id)).map((agent) => agent.id),
      }
    },

    async agentAvatar(id: string) {
      if (state.status !== "signed-in" || state.permission.status !== "verified" || !state.tenantId) return null
      const session = state
      const image = await readAgentAvatar(origin, state.token, state.tenantId, id).catch(() => null)

      return state === session ? image : null
    },

    setServer(raw: string): RsmStatus {
      if (state.status === "disabled") throw new RsmBrokerError("disabled")

      // A live attempt or session belongs to the origin that issued it; switching underneath would verify against
      // the wrong server.
      if (state.status === "signed-in" || state.status === "authorizing") throw new RsmBrokerError("session-active")

      const next = parseEnterpriseOrigin(raw)

      if (!next) throw new RsmBrokerError("invalid-origin")

      if (next !== origin) {
        origin = next
        publish()
      }

      return status()
    },

    login(): RsmStatus {
      if (state.status === "disabled") throw new RsmBrokerError("disabled")
      dispatch({ type: "login.requested" })

      return status()
    },

    cancelLogin(): RsmStatus {
      dispatch({ type: "login.cancelled" })

      return status()
    },

    selectTenant(tenantId: string): RsmStatus {
      requireSignIn()

      if (state.status === "signed-in" && !state.tenants.some((tenant) => tenant.id === tenantId))
        throw new RsmBrokerError("invalid-tenant")
      dispatch({ type: "tenant.selected", tenantId })

      return status()
    },

    revalidate(): RsmStatus {
      requireSignIn()
      dispatch({ type: "revalidate.requested" })

      return status()
    },

    logout(): RsmStatus {
      if (state.status === "disabled") throw new RsmBrokerError("disabled")

      if (state.status !== "signed-in" && state.status !== "authorizing") throw new RsmBrokerError("not-signed-in")
      dispatch({ type: "logout.requested" })

      return status()
    },

    dispose() {
      agentScope.abort()
      abortRequest()
      const active = pending

      if (!active) return
      pending = undefined
      clearTimeout(active.timer)
      active.settle({ error: "cancelled" })
      active.server.close()
    },
  }
}

export type RsmBroker = ReturnType<typeof createRsmBroker>

function listen() {
  return new Promise<http.Server | undefined>((resolve) => {
    const server = http.createServer()
    server.on("clientError", (_error, socket) => socket.destroy())
    server.once("error", () => resolve(undefined))
    server.listen(0, LOOPBACK_HOST, () => {
      server.removeAllListeners("error")
      resolve(server)
    })
  })
}

function sameState(actual: string, expected: string) {
  const left = Buffer.from(actual)
  const right = Buffer.from(expected)

  return left.length === right.length && timingSafeEqual(left, right)
}

function callbackPage(text: string) {
  const safe = text.replace(/[&<>"]/g, (character) => `&#${character.charCodeAt(0)};`)

  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="referrer" content="no-referrer"><title>${safe}</title></head><body style="font-family:system-ui;padding:3rem;line-height:1.6">${safe}</body></html>`
}
