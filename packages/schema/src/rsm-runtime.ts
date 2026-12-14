import { Schema } from "effect"
import { RsmModel } from "./rsm-model.js"
import { optional } from "./schema.js"

// General-purpose tools use the desktop user's local permissions, independently of the enterprise tool catalog.
export const RsmLocalTools = ["read", "write", "edit", "patch", "grep", "glob", "shell"] as const

export const RsmIntent = Schema.Union([
  Schema.Struct({ kind: Schema.Literal("model") }),
  Schema.Struct({ kind: Schema.Literal("tool"), tool_id: Schema.NonEmptyString }),
  Schema.Struct({ kind: Schema.Literal("skill"), resource_id: Schema.NonEmptyString, digest: Schema.NonEmptyString }),
])
export type RsmIntent = typeof RsmIntent.Type

export const RsmServerTool = Schema.Struct({
  tool_id: Schema.NonEmptyString,
  name: Schema.String.check(Schema.isPattern(/^[A-Za-z0-9_-]{1,128}$/)),
  description: Schema.String,
  mcp_server: Schema.optionalKey(Schema.Struct({ id: Schema.NonEmptyString, name: Schema.String })),
  input_schema: Schema.Record(Schema.String, Schema.Unknown),
  output_schema: Schema.optionalKey(Schema.Record(Schema.String, Schema.Unknown)),
})
export type RsmServerTool = typeof RsmServerTool.Type

export const RsmToolResult = Schema.Struct({
  content: Schema.Array(
    Schema.Union([
      Schema.Struct({ type: Schema.Literal("text"), text: Schema.String }),
      Schema.Struct({ type: Schema.Literals(["image", "audio"]), data: Schema.String, mimeType: Schema.String }),
      Schema.Struct({ type: Schema.Literal("resource_link"), uri: Schema.String, name: Schema.String }),
      Schema.Struct({
        type: Schema.Literal("resource"),
        resource: Schema.Union([
          Schema.Struct({ uri: Schema.String, text: Schema.String, mimeType: Schema.optionalKey(Schema.String) }),
          Schema.Struct({ uri: Schema.String, blob: Schema.String, mimeType: Schema.optionalKey(Schema.String) }),
        ]),
      }),
    ]),
  ),
  structuredContent: Schema.optionalKey(Schema.Record(Schema.String, Schema.Unknown)),
  isError: Schema.Boolean,
})
export type RsmToolResult = typeof RsmToolResult.Type

export const RsmToolCall = Schema.Struct({
  tool_id: Schema.NonEmptyString,
  arguments: Schema.Record(Schema.String, Schema.Unknown),
  call_id: Schema.NonEmptyString,
})
export type RsmToolCall = typeof RsmToolCall.Type

export const RsmToolReply = Schema.Union([
  Schema.Struct({ ok: Schema.Literal(true), result: RsmToolResult }),
  Schema.Struct({ ok: Schema.Literal(false), message: Schema.String }),
])
export type RsmToolReply = typeof RsmToolReply.Type

// These messages travel only on the inherited desktop/CLI process channel.
export const RsmBinding = Schema.Struct({
  id: Schema.NonEmptyString,
  name: Schema.String,
  description: Schema.String,
  instructions: Schema.String,
  model: Schema.NullOr(Schema.String),
  tools: Schema.Record(Schema.String, Schema.String),
  // Local MCP servers this agent may use. Their tools run on this host and are treated as local capabilities.
  mcp: Schema.Array(Schema.String).pipe(optional),
  plugins: Schema.optionalKey(Schema.Array(Schema.NonEmptyString)),
  server_tools: Schema.optionalKey(Schema.Array(RsmServerTool)),
  skills: Schema.Array(
    Schema.Struct({
      name: Schema.String,
      resource_id: Schema.String,
      authorization_source: Schema.optionalKey(Schema.String),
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
  // `null` releases the managed credential without ending the service; a running request keeps the snapshot it took.
  Schema.Struct({ type: Schema.Literal("model-config"), config: Schema.NullOr(RsmModel.Managed) }),
  Schema.Struct({ type: Schema.Literal("decision"), id: Schema.String, allowed: Schema.Boolean }),
  Schema.Struct({ type: Schema.Literal("tool-result"), id: Schema.String, reply: RsmToolReply }),
])
export const RsmChildMessage = Schema.Union([
  Schema.Struct({ type: Schema.Literal("channel-ready") }),
  Schema.Struct({ type: Schema.Literal("model-ready") }),
  Schema.Struct({ type: Schema.Literal("bound") }),
  Schema.Struct({ type: Schema.Literal("model-config-applied") }),
  Schema.Struct({ type: Schema.Literal("authorize"), id: Schema.String, intent: RsmIntent }),
  Schema.Struct({ type: Schema.Literal("tool-call"), call: RsmToolCall }),
])
