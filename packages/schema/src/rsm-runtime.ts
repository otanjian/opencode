import { Schema } from "effect"

export const RsmIntent = Schema.Union([
  Schema.Struct({ kind: Schema.Literal("model") }),
  Schema.Struct({ kind: Schema.Literal("tool"), tool_id: Schema.NonEmptyString }),
  Schema.Struct({ kind: Schema.Literal("skill"), resource_id: Schema.NonEmptyString, digest: Schema.NonEmptyString }),
])
export type RsmIntent = typeof RsmIntent.Type

// These messages travel only on the inherited desktop/CLI process channel.
export const RsmBinding = Schema.Struct({
  id: Schema.NonEmptyString,
  name: Schema.String,
  description: Schema.String,
  instructions: Schema.String,
  model: Schema.NullOr(Schema.String),
  tools: Schema.Record(Schema.String, Schema.String),
  skills: Schema.Array(
    Schema.Struct({
      name: Schema.String,
      resource_id: Schema.String,
      digest: Schema.String,
      path: Schema.String,
      description: Schema.String,
      files: Schema.Array(Schema.Struct({ relative_path: Schema.String, digest: Schema.String })),
    }),
  ),
})
export type RsmBinding = typeof RsmBinding.Type

export const RsmParentMessage = Schema.Union([
  Schema.Struct({ type: Schema.Literal("bind"), binding: RsmBinding }),
  Schema.Struct({ type: Schema.Literal("model"), model: Schema.NonEmptyString }),
  Schema.Struct({ type: Schema.Literal("decision"), id: Schema.String, allowed: Schema.Boolean }),
])
export const RsmChildMessage = Schema.Union([
  Schema.Struct({ type: Schema.Literal("model-ready") }),
  Schema.Struct({ type: Schema.Literal("bound") }),
  Schema.Struct({ type: Schema.Literal("authorize"), id: Schema.String, intent: RsmIntent }),
])
