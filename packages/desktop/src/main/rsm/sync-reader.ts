import { spawn } from "node:child_process"
import { stat } from "node:fs/promises"
import path from "node:path"
import { randomUUID } from "node:crypto"
import { Option, Schema } from "effect"
import { RsmSync } from "@opencode/schema/rsm-sync"

const decode = Schema.decodeUnknownOption(
  Schema.Union([RsmSync.Reply, Schema.Struct({ type: Schema.Literal("sync-ready") })]),
)

export async function openSyncReader(input: {
  file: string
  identity: RsmSync.Identity
  reconcile: boolean
  command: readonly string[]
  signal: AbortSignal
}) {
  if (!(await stat(input.file)).isFile()) throw new Error("Sync source is unavailable")
  input.signal.throwIfAborted()
  const root = path.dirname(input.file)

  const child = spawn(input.command[0], [...input.command.slice(1), "serve", "--stdio"], {
    cwd: root,
    stdio: ["ignore", "ignore", "ignore", "ipc"],
    serialization: "json",
    windowsHide: true,
    env: {
      ...process.env,
      OPENCODE_DB: input.file,
      OPENCODE_RSM_SYNC_READER: "1",
      OPENCODE_RSM_BRIDGE: undefined,
      OPENCODE_PASSWORD: undefined,
      OPENCODE_SERVER_PASSWORD: undefined,
      OPENCODE_CONFIG_DIR: path.join(root, "config"),
      XDG_DATA_HOME: path.join(root, "data"),
      XDG_STATE_HOME: path.join(root, "state"),
      XDG_CACHE_HOME: path.join(root, "cache"),
    },
  })

  const ready = Promise.withResolvers<void>()

  const pending = new Map<
    string,
    { resolve: (result: RsmSync.Reply["result"]) => void; reject: (error: Error) => void }
  >()

  const close = () => {
    input.signal.removeEventListener("abort", close)
    ready.reject(new Error("Sync reader closed"))

    for (const reply of pending.values()) reply.reject(new Error("Sync reader closed"))
    pending.clear()
    child.kill()
  }

  child.on("error", close)
  child.once("exit", close)
  input.signal.addEventListener("abort", close, { once: true })
  child.on("message", (raw) => {
    const message = decode(raw)

    if (Option.isNone(message)) return

    if ("type" in message.value) return ready.resolve()
    pending.get(message.value.id)?.resolve(message.value.result)
  })

  async function request(operation: RsmSync.Request["operation"]) {
    input.signal.throwIfAborted()
    const id = randomUUID()
    const reply = Promise.withResolvers<RsmSync.Reply["result"]>()
    pending.set(id, reply)
    const timer = setTimeout(() => reply.reject(new Error("Sync reader timed out")), 60_000)

    try {
      child.send({ id, operation }, (error) => {
        if (error) reply.reject(error)
      })
      const result = await reply.promise

      if (result.type === "error") throw new Error("Sync source could not be read")

      return result
    } finally {
      clearTimeout(timer)
      pending.delete(id)
    }
  }

  const timer = setTimeout(close, 60_000)

  try {
    await ready.promise
    const result = await request({ type: "open", identity: input.identity, reconcile: input.reconcile })

    if (result.type !== "ready") throw new Error("Invalid sync source")

    return {
      source_id: result.source_id,
      read: async () => {
        const result = await request({ type: "read" })

        if (result.type !== "batch") throw new Error("Invalid sync batch")

        return result
      },
      ack: async (accepted: readonly RsmSync.Accepted[]) => {
        const result = await request({ type: "ack", accepted })

        if (result.type !== "acked") throw new Error("Invalid sync acknowledgement")
      },
      close,
    }
  } catch (error) {
    close()
    throw error
  } finally {
    clearTimeout(timer)
  }
}
