export * as RsmModel from "./rsm-model.js"

import { Schema } from "effect"
import { NonNegativeInt, optional } from "./schema.js"

/**
 * The provider id the managed default model is installed under in the local catalog.
 *
 * The server's provider id stays inside this snapshot so a personal provider with the same id keeps its own
 * configuration, and an enterprise agent preference can still be matched against the server's identity.
 */
export const providerID = "rsm"

/**
 * Provider protocols this client can execute with a packaged adapter.
 *
 * An unknown protocol is refused instead of installing a package the server names.
 */
export const protocols = [
  "openai",
  "openai-compatible",
  "anthropic",
  "anthropic-compatible",
  "deepseek",
  "google",
] as const

export const Protocol = Schema.Literals(protocols).annotate({ identifier: "RsmModel.Protocol" })
export type Protocol = typeof Protocol.Type

/** The bundled entrypoint that speaks each protocol. */
export const packages = {
  openai: "@opencode/ai/providers/openai",
  "openai-compatible": "@opencode/ai/providers/openai-compatible",
  anthropic: "@opencode/ai/providers/anthropic",
  "anthropic-compatible": "@opencode/ai/providers/anthropic-compatible",
  deepseek: "@opencode/ai/providers/deepseek",
  google: "@opencode/ai/providers/google",
} as const satisfies Record<Protocol, string>

/** A real credential: management endpoints answer with a masked placeholder, which is never usable here. */
export const ApiKey = Schema.String.check(Schema.isMinLength(8), Schema.isPattern(/^[^\s*•…]+$/u)).annotate({
  identifier: "RsmModel.ApiKey",
})
export type ApiKey = typeof ApiKey.Type

export const Capabilities = Schema.Struct({
  /** Whether the model accepts tool calls. Defaults to true. */
  tools: optional(Schema.Boolean),
  input: optional(Schema.Array(Schema.String)),
  output: optional(Schema.Array(Schema.String)),
  temperature: optional(Schema.Boolean),
}).annotate({ identifier: "RsmModel.Capabilities" })
export type Capabilities = typeof Capabilities.Type

export const Limits = Schema.Struct({
  context: optional(NonNegativeInt),
  input: optional(NonNegativeInt),
  output: optional(NonNegativeInt),
}).annotate({ identifier: "RsmModel.Limits" })
export type Limits = typeof Limits.Type

export interface Managed extends Schema.Schema.Type<typeof Managed> {}
/**
 * One default model and its real key, scoped to the verified instance, account and tenant.
 *
 * The key is a credential: it stays in main-process and child-process memory and never enters a document, the
 * credential database, a public projection or a log line.
 */
export const Managed = Schema.Struct({
  protocol_version: Schema.Literal(1),
  instance_id: Schema.NonEmptyString,
  user_id: Schema.NonEmptyString,
  tenant_id: Schema.NonEmptyString,
  provider: Schema.Struct({
    /** The server's provider identity. The local catalog keeps it separate from the local provider id. */
    id: Schema.NonEmptyString,
    name: Schema.String,
    protocol: Protocol,
    base_url: Schema.NonEmptyString,
  }),
  model: Schema.Struct({
    id: Schema.NonEmptyString,
    name: Schema.String,
    capabilities: Capabilities.pipe(optional),
    limits: Limits.pipe(optional),
  }),
  api_key: ApiKey,
}).annotate({ identifier: "RsmModel.Managed" })

/** The server's answer for `GET /api/desktop/runtime/model-config`. */
export const Response = Schema.Struct({
  status: Schema.Literal("success"),
  data: Managed,
}).annotate({ identifier: "RsmModel.Response" })
export type Response = typeof Response.Type
