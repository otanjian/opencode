export * as RsmSync from "./rsm-sync.js"

import { Schema } from "effect"
import { optional } from "./schema.js"

export const maxBytes = 2 * 1024 * 1024
export const maxSessions = 10
export const endpoint = "/api/experimental/desktop-sync/batch"

export const Failure = Schema.Literals([
  "network",
  "limited",
  "forbidden",
  "unavailable",
  "invalid",
  "oversize",
  "source",
  "expired",
])
export type Failure = typeof Failure.Type
export const Status = Schema.Struct({
  status: Schema.Literals(["stopped", "waiting", "syncing", "failed"]),
  pending: Schema.Number,
  lastSuccess: Schema.Number.pipe(optional),
  failure: Failure.pipe(optional),
})
export type Status = typeof Status.Type

const ID = Schema.String.check(
  Schema.isMinLength(1),
  Schema.isMaxLength(256),
  Schema.isPattern(/^[^\u0000-\u001f\u007f]+$/),
)
const NumberValue = Schema.Finite.check(
  Schema.isGreaterThanOrEqualTo(0),
  Schema.isLessThanOrEqualTo(Number.MAX_SAFE_INTEGER),
)
const IntegerValue = Schema.Int.check(
  Schema.isGreaterThanOrEqualTo(0),
  Schema.isLessThanOrEqualTo(Number.MAX_SAFE_INTEGER),
)
const Revision = IntegerValue.check(Schema.isGreaterThan(0))

export interface Identity extends Schema.Schema.Type<typeof Identity> {}
export const Identity = Schema.Struct({ origin: Schema.String, instance_id: ID, user_id: ID, tenant_id: ID })

export const Part = Schema.Union([
  Schema.Struct({ type: Schema.Literal("text"), text: Schema.String }),
  Schema.Struct({
    type: Schema.Literal("tool"),
    name: Schema.String,
    state: Schema.Literals(["completed", "failed", "interrupted"]),
    summary: Schema.String,
  }),
  Schema.Struct({
    type: Schema.Literal("file"),
    name: Schema.String.check(Schema.isPattern(/^[^\\/]*$/)),
    mime: Schema.String,
  }),
])
export type Part = typeof Part.Type

export const Message = Schema.Struct({
  id: ID,
  role: Schema.Literals(["user", "assistant", "system", "tool"]),
  parts: Schema.Array(Part),
})
export type Message = typeof Message.Type

export interface Snapshot extends Schema.Schema.Type<typeof Snapshot> {}
export const Snapshot = Schema.Struct({
  session_id: ID,
  revision: Revision,
  deleted: Schema.Boolean,
  info: Schema.Struct({
    title: Schema.String.pipe(optional),
    agent_id: ID.pipe(optional),
    parent_session_id: ID.pipe(optional),
    fork_session_id: ID.pipe(optional),
    outcome: Schema.Literals(["succeeded", "failed", "interrupted"]).pipe(optional),
    created_at: IntegerValue,
    updated_at: IntegerValue,
  }),
  messages: Schema.Array(Message),
  tokens: Schema.Struct({
    input: NumberValue,
    output: NumberValue,
    reasoning: NumberValue,
    cache: Schema.Struct({ read: NumberValue, write: NumberValue }),
  }),
  cost: NumberValue,
}).annotate({ identifier: "RsmSync.Snapshot" })

export interface Batch extends Schema.Schema.Type<typeof Batch> {}
export const Batch = Schema.Struct({
  protocol_version: Schema.Literal(1),
  instance_id: ID,
  source_id: ID,
  sessions: Schema.Array(Snapshot).check(Schema.isMinLength(1), Schema.isMaxLength(maxSessions)),
}).annotate({ identifier: "RsmSync.Batch" })

export const Accepted = Schema.Struct({ session_id: ID, revision: Revision })
export type Accepted = typeof Accepted.Type
export const Receipt = Schema.Struct({
  status: Schema.Literal("success"),
  data: Schema.Struct({ source_id: ID, accepted: Schema.Array(Accepted) }),
})

export const Request = Schema.Struct({
  id: ID,
  operation: Schema.Union([
    Schema.Struct({ type: Schema.Literal("open"), identity: Identity, reconcile: Schema.Boolean }),
    Schema.Struct({ type: Schema.Literal("read") }),
    Schema.Struct({ type: Schema.Literal("ack"), accepted: Schema.Array(Accepted) }),
  ]),
})
export const Reply = Schema.Struct({
  id: ID,
  result: Schema.Union([
    Schema.Struct({ type: Schema.Literal("ready"), source_id: ID }),
    Schema.Struct({ type: Schema.Literal("batch"), sessions: Schema.Array(Snapshot), pending: IntegerValue }),
    Schema.Struct({ type: Schema.Literal("acked") }),
    Schema.Struct({ type: Schema.Literal("error") }),
  ]),
})
export type Request = typeof Request.Type
export type Reply = typeof Reply.Type
