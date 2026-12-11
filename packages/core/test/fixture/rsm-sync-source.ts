// A real persisted Session fixture for the cross-process desktop sync checks.
import { Effect } from "effect"
import { AppNodeBuilder } from "@opencode/core/effect/app-node-builder"
import { LayerNode } from "@opencode/util/effect/layer-node"
import { Global } from "@opencode/util/global"
import { Database } from "@opencode/core/database/database"
import { Bus } from "@opencode/core/bus"
import { Session } from "@opencode/core/session"
import { SessionInbox } from "@opencode/core/session/inbox"
import { SessionExecution } from "@opencode/core/session/execution"
import { Project } from "@opencode/core/project"
import { LocationServiceMap } from "@opencode/core/location-service-map"
import { RsmSync } from "@opencode/core/rsm-sync/index"
import { SessionEvent } from "@opencode/schema/session-event"
import { Money } from "@opencode/schema/money"
import { Location } from "@opencode/schema/location"
import { AbsolutePath } from "@opencode/schema/schema"
import { globalProjectNode } from "../lib/project"
import { promptLocationNode } from "./prompt-location"

const input = await Bun.file(process.argv[2]!).json()
RsmSync.configure(input.identity)
await Effect.runPromise(
  Effect.gen(function* () {
    const database = yield* Database.Service
    const sessions = yield* Session.Service
    const bus = yield* Bus.Service
    yield* RsmSync.initialize(database.db)
    const id = input.session_id
      ? Session.ID.make(input.session_id)
      : (yield* sessions.create({
          location: Location.Ref.make({ directory: AbsolutePath.make(input.root) }),
          title: "Synthetic integration session",
        })).id
    if (input.operation === "delete") yield* sessions.remove(id)
    if (input.operation === "seed") {
      yield* sessions.prompt({ sessionID: id, text: "合成联调消息 — synthetic message", resume: false })
      yield* SessionInbox.promote(database.db, bus, id, "steer")
    }
    if (input.operation !== "delete") {
      yield* sessions.rename({ sessionID: id, title: input.operation === "seed" ? "Synthetic" : "Updated synthetic" })
      yield* bus.publish(SessionEvent.UsageRecorded, {
        sessionID: id,
        source: "title",
        tokens: { input: 12.5, output: 4, reasoning: 1, cache: { read: 2, write: 3 } },
        cost: Money.USD.make(0.0000000123),
      })
    }
    const batch = yield* RsmSync.read(database.db)
    yield* Effect.promise(() => Bun.write(input.output, JSON.stringify({ session_id: id, ...batch })))
  }).pipe(
    Effect.scoped,
    Effect.provide(
      AppNodeBuilder.build(LayerNode.group([Database.node, Bus.node, Session.node, SessionInbox.node]), [
        Database.node.replace(Database.configured({ path: input.file })),
        Global.node.replace(
          Global.layerWith(
            Object.fromEntries(
              ["home", "data", "cache", "config", "state", "tmp", "bin", "log", "repos"].map((key) => [
                key,
                input.root,
              ]),
            ),
          ),
        ),
        Project.node.replace(globalProjectNode),
        LocationServiceMap.node.replace(promptLocationNode),
        SessionExecution.node.replace(SessionExecution.noopLayer),
      ]),
    ),
  ),
)
