import { RsmRuntime } from "@opencode/core/rsm-runtime"
import { RsmSync } from "@opencode/core/rsm-sync/index"
import { Identity } from "@opencode/schema/rsm-sync"
import { RsmParentMessage } from "@opencode/schema/rsm-runtime"
import { randomUUID } from "node:crypto"
import { Option, Schema } from "effect"

export function bindDesktopRuntime() {
  if (!process.send || !process.connected) throw new Error("Missing desktop runtime channel")
  const owner = process.env.OPENCODE_RSM_SYNC_IDENTITY
  delete process.env.OPENCODE_RSM_SYNC_IDENTITY
  RsmSync.configure(owner ? Schema.decodeUnknownSync(Schema.fromJsonString(Identity))(owner) : undefined)
  const account = process.env.OPENCODE_RSM_BRIDGE_MODE === "account"
  delete process.env.OPENCODE_RSM_BRIDGE_MODE
  const ready = Promise.withResolvers<void>()
  const pending = new Map<string, (allowed: boolean) => void>()
  const decode = Schema.decodeUnknownOption(RsmParentMessage)
  process.once("disconnect", () => {
    for (const finish of pending.values()) finish(false)
    // The owner and its session are gone. No durable work may resume under another identity.
    process.exit(0)
  })
  process.on("message", (input) => {
    const decoded = decode(input)
    if (Option.isNone(decoded)) return
    const message = decoded.value
    if (message.type === "model-config") {
      RsmRuntime.setManagedModel(message.config)
      process.send!({ type: "model-config-applied" })
      // The account service has no agent to bind; its credential is the only reason it waits for the channel.
      if (account) ready.resolve()
      return
    }
    if (message.type === "model") {
      RsmRuntime.setModel(message.model)
      process.send!({ type: "model-ready" })
      return
    }
    if (message.type === "decision") return pending.get(message.id)?.(message.allowed)
    RsmRuntime.bind(message.binding, async (intent) => {
      const id = randomUUID()
      const reply = Promise.withResolvers<boolean>()
      const timer = setTimeout(() => reply.resolve(false), 15_000)
      pending.set(id, reply.resolve)
      try {
        process.send!({ type: "authorize", id, intent })
        return await reply.promise
      } finally {
        clearTimeout(timer)
        pending.delete(id)
      }
    })
    process.send!({ type: "bound" })
    ready.resolve()
  })
  // Tell the owner the channel can receive before it sends a snapshot or a binding.
  process.send({ type: "channel-ready" })
  return ready.promise
}
