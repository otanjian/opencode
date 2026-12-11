import { expect } from "bun:test"
import { Effect } from "effect"
import { sql } from "drizzle-orm"
import { AppNodeBuilder } from "@opencode/core/effect/app-node-builder"
import { LayerNode } from "@opencode/util/effect/layer-node"
import { Database } from "@opencode/core/database/database"
import { Bus } from "@opencode/core/bus"
import { Session } from "@opencode/core/session"
import { SessionInbox } from "@opencode/core/session/inbox"
import { SessionTransfer } from "@opencode/core/session/transfer"
import { SessionExecution } from "@opencode/core/session/execution"
import { Project } from "@opencode/core/project"
import { LocationServiceMap } from "@opencode/core/location-service-map"
import { RsmSync } from "@opencode/core/rsm-sync/index"
import { SessionEvent } from "@opencode/schema/session-event"
import { Money } from "@opencode/schema/money"
import { Location } from "@opencode/schema/location"
import { AbsolutePath } from "@opencode/schema/schema"
import { Agent } from "@opencode/schema/agent"
import { Model } from "@opencode/schema/model"
import { Provider } from "@opencode/schema/provider"
import { SessionMessage } from "@opencode/schema/session-message"
import { testEffect } from "./lib/effect"
import { globalProjectNode } from "./lib/project"
import { promptLocationNode } from "./fixture/prompt-location"

const it = testEffect(
  AppNodeBuilder.build(
    LayerNode.group([Database.node, Bus.node, Session.node, SessionInbox.node, SessionTransfer.node]),
    [
      Project.node.replace(globalProjectNode),
      LocationServiceMap.node.replace(promptLocationNode),
      SessionExecution.node.replace(SessionExecution.noopLayer),
    ],
  ),
)
const owner = { origin: "https://sync.test", instance_id: "inst_test", user_id: "user_test", tenant_id: "tenant_test" }
const location = Location.Ref.make({ directory: AbsolutePath.make("/project") })
const tokens = { input: 12.5, output: 4, reasoning: 1, cache: { read: 2, write: 3 } }

const setup = Effect.gen(function* () {
  const database = yield* Database.Service
  RsmSync.configure(owner)
  yield* Effect.addFinalizer(() => Effect.sync(() => RsmSync.configure(undefined)))
  yield* RsmSync.initialize(database.db)
  return database.db
})

it.effect("uploads settled readable content without reasoning, provider native data or attachment bytes", () =>
  Effect.gen(function* () {
    const db = yield* setup
    const sessions = yield* Session.Service
    const bus = yield* Bus.Service
    const session = yield* sessions.create({ location })
    const assistantMessageID = SessionMessage.ID.create()
    const base = { sessionID: session.id, assistantMessageID }
    yield* bus.publish(SessionEvent.Step.Started, {
      ...base,
      agent: Agent.ID.make("synthetic-agent"),
      model: { id: Model.ID.make("synthetic"), providerID: Provider.ID.make("synthetic") },
      started: 1,
    })
    yield* bus.publish(SessionEvent.Text.Started, { ...base, ordinal: 0 })
    yield* bus.publish(SessionEvent.Text.Ended, {
      ...base,
      ordinal: 0,
      text: "Readable reply",
      native: { private: "provider-native" },
    })
    yield* bus.publish(SessionEvent.Reasoning.Started, { ...base, ordinal: 1 })
    yield* bus.publish(SessionEvent.Reasoning.Ended, { ...base, ordinal: 1, text: "private-reasoning" })
    expect((yield* RsmSync.read(db)).sessions[0]!.messages).toEqual([])
    yield* bus.publish(SessionEvent.Tool.Input.Started, { ...base, id: "file", name: "synthetic-tool" })
    yield* bus.publish(SessionEvent.Tool.Called, { ...base, id: "file", input: {}, executed: true })
    yield* bus.publish(SessionEvent.Tool.Success, {
      ...base,
      id: "file",
      executed: true,
      content: [
        { type: "text", text: "Tool summary" },
        {
          type: "file",
          name: "/private/result.txt",
          mime: "text/plain",
          uri: "data:text/plain;base64,cHJpdmF0ZS1ieXRlcw==",
        },
      ],
    })
    yield* bus.publish(SessionEvent.Step.Ended, {
      ...base,
      finish: "stop",
      tokens,
      cost: Money.USD.make(0.1),
      native: { private: "step-native" },
    })
    const snapshot = (yield* RsmSync.read(db)).sessions[0]!
    expect(snapshot.messages).toEqual([
      {
        id: assistantMessageID,
        role: "assistant",
        parts: [
          { type: "text", text: "Readable reply" },
          { type: "tool", name: "synthetic-tool", state: "completed", summary: "Tool summary" },
          { type: "file", name: "result.txt", mime: "text/plain" },
        ],
      },
    ])
    expect(snapshot.tokens).toEqual(tokens)
    expect(JSON.stringify(snapshot)).not.toContain("private")
  }),
)

it.effect("projects auxiliary usage, exact acknowledgements, deletion and transaction rollback", () =>
  Effect.gen(function* () {
    const db = yield* setup
    const sessions = yield* Session.Service
    const bus = yield* Bus.Service
    const session = yield* sessions.create({ location, title: "Synthetic" })
    const old = (yield* RsmSync.read(db)).sessions[0]!
    yield* bus.publish(SessionEvent.UsageRecorded, {
      sessionID: session.id,
      source: "title",
      tokens,
      cost: Money.USD.make(0.0000000123),
    })
    yield* RsmSync.acknowledge(db, [{ session_id: old.session_id, revision: old.revision }])
    const current = yield* RsmSync.read(db)
    expect(current.pending).toBe(1)
    expect(current.sessions[0]!.tokens).toEqual(tokens)
    expect(current.sessions[0]!.cost).toBe(0.0000000123)
    yield* db
      .transaction(() =>
        sessions.rename({ sessionID: session.id, title: "Rolled back" }).pipe(Effect.andThen(Effect.fail("abort"))),
      )
      .pipe(Effect.flip)
    expect((yield* RsmSync.read(db)).sessions).toEqual(current.sessions)
    yield* sessions.remove(session.id)
    const deleted = (yield* RsmSync.read(db)).sessions[0]!
    expect(deleted.deleted).toBe(true)
    expect(deleted.tokens).toEqual(tokens)
    expect(deleted.messages).toEqual([])
    yield* RsmSync.acknowledge(db, [{ session_id: deleted.session_id, revision: deleted.revision }])
    expect((yield* RsmSync.read(db)).pending).toBe(0)
  }),
)

it.effect("imports cumulative values, forks from zero, and snapshots only delivered messages before a revert", () =>
  Effect.gen(function* () {
    const db = yield* setup
    const sessions = yield* Session.Service
    const bus = yield* Bus.Service
    const transfer = yield* SessionTransfer.Service
    const session = yield* sessions.create({ location })
    yield* sessions.prompt({ sessionID: session.id, text: "Visible", resume: false })
    yield* SessionInbox.promote(db, bus, session.id, "steer")
    yield* sessions.prompt({ sessionID: session.id, text: "Undelivered", resume: false })
    yield* bus.publish(SessionEvent.UsageRecorded, {
      sessionID: session.id,
      source: "title",
      tokens,
      cost: Money.USD.make(0.1),
    })
    const snapshot = (yield* RsmSync.read(db)).sessions.find((row) => row.session_id === session.id)!
    expect(snapshot.messages.map((row) => row.parts)).toEqual([[{ type: "text", text: "Visible" }]])
    const exported = yield* transfer.export({ sessionID: session.id })
    const imported = yield* transfer.import({
      location,
      data: { ...exported, info: { ...exported.info, id: Session.ID.create() }, messages: [] },
    })
    const forked = yield* sessions.fork({ sessionID: session.id })
    const snapshots = (yield* RsmSync.read(db)).sessions
    expect(snapshots.find((row) => row.session_id === imported.id)!.tokens).toEqual(tokens)
    expect(snapshots.find((row) => row.session_id === forked.id)!.tokens.input).toBe(0)
    yield* bus.publish(SessionEvent.RevertEvent.Staged, {
      sessionID: session.id,
      revert: { messageID: exported.messages[0]!.id },
    })
    expect((yield* RsmSync.read(db)).sessions.find((row) => row.session_id === session.id)!.messages).toEqual([])
    yield* bus.publish(SessionEvent.RevertEvent.Cleared, { sessionID: session.id })
    expect((yield* RsmSync.read(db)).sessions.find((row) => row.session_id === session.id)!.messages).toEqual(
      snapshot.messages,
    )
  }),
)

it.effect("reconnect recovers disabled captures and missing sessions without adopting another identity", () =>
  Effect.gen(function* () {
    const db = yield* setup
    const sessions = yield* Session.Service
    const first = yield* sessions.create({ location })
    const before = (yield* RsmSync.read(db)).sessions[0]!
    yield* RsmSync.acknowledge(db, [{ session_id: first.id, revision: before.revision }])
    RsmSync.configure(undefined)
    yield* sessions.remove(first.id)
    const second = yield* sessions.create({ location })
    expect((yield* RsmSync.read(db)).pending).toBe(0)
    yield* RsmSync.reconcile(db)
    const after = (yield* RsmSync.read(db)).sessions
    expect(after.find((row) => row.session_id === first.id)!.deleted).toBe(true)
    expect(after.find((row) => row.session_id === second.id)!.deleted).toBe(false)
    const rejected = yield* RsmSync.initialize(db, { ...owner, user_id: "another" }).pipe(Effect.exit)
    expect(rejected._tag).toBe("Failure")
    expect((yield* db.all<{ identity: string }>(sql`select identity from sync_source`))[0]!.identity).toContain(
      "user_test",
    )
  }),
)
