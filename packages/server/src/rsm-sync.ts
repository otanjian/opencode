import { Database } from "@opencode/core/database/database"
import { RsmSync } from "@opencode/core/rsm-sync/index"
import { Request, type Reply } from "@opencode/schema/rsm-sync"
import { Effect, Option, Schema } from "effect"

/** Private, database-only reader. No HTTP server, plugins, model or SessionRunner is composed. */
export const runDesktopSyncReader = (path: string) =>
  Effect.gen(function* () {
    if (!process.send || !process.connected) return yield* Effect.die(new Error("Missing desktop channel"))
    const database = yield* Database.Service
    const context = yield* Effect.context<Database.Service>()
    const run = Effect.runPromiseWith(context)
    const decode = Schema.decodeUnknownOption(Request)
    let source: string | undefined
    let pending = Promise.resolve()
    yield* Effect.callback<void>((resume) => {
      const listener = (raw: unknown) => {
        const decoded = decode(raw)
        if (Option.isNone(decoded)) return
        const request = decoded.value
        pending = pending.then(async () => {
          const result = await run(
            Effect.gen(function* (): Effect.gen.Return<Reply["result"]> {
              const operation = request.operation
              if (operation.type === "open") {
                source = yield* RsmSync.initialize(database.db, operation.identity)
                if (!source) return { type: "error" }
                if (operation.reconcile) yield* RsmSync.reconcile(database.db)
                return { type: "ready", source_id: source }
              }
              if (!source) return { type: "error" }
              if (operation.type === "read") return { type: "batch", ...(yield* RsmSync.read(database.db)) }
              yield* RsmSync.acknowledge(database.db, operation.accepted)
              return { type: "acked" }
            }),
          ).catch(() => ({ type: "error" as const }))
          if (process.connected) process.send?.({ id: request.id, result })
        })
      }
      const disconnect = () => {
        void pending.finally(() => resume(Effect.void))
      }
      process.on("message", listener)
      process.once("disconnect", disconnect)
      process.send?.({ type: "sync-ready" })
      return Effect.sync(() => {
        process.off("message", listener)
        process.off("disconnect", disconnect)
      })
    })
  }).pipe(Effect.provide(Database.layer({ path })))
