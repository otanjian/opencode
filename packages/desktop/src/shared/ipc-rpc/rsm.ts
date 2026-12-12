import { Schema } from "effect"
import { Rpc, RpcGroup } from "effect/rpc"
import { RsmModel } from "@opencode/schema/rsm-model"
import { RsmSync } from "@opencode/schema/rsm-sync"

/** The fixed public client id the rsmagent environment registers for this app. */
export const rsmClientID = "rsmdesktop"

/** The default enterprise origin. A build may point at another one through OPENCODE_RSM_DESKTOP_ORIGIN. */
export const rsmDefaultOrigin = "http://183.251.94.94:9900"

// Reasons a login, a verification or a tenant read did not succeed. The renderer owns the copy for each one.
export const rsmFailureCodes = [
  "authorization-cancelled",
  "authorization-timeout",
  "authorization-failed",
  "client-unregistered",
  "unverified",
  "session-expired",
  "membership-revoked",
  "password-change-required",
  "account-disabled",
] as const

export type RsmFailureCode = (typeof rsmFailureCodes)[number]

export const RsmFailure = Schema.Struct({
  code: Schema.Literals(rsmFailureCodes),
  message: Schema.optionalKey(Schema.String),
})

export type RsmFailure = typeof RsmFailure.Type

// A request the renderer may not make in the current state.
export const rsmErrorCodes = [
  "disabled",
  "not-signed-in",
  "invalid-tenant",
  "invalid-origin",
  "session-active",
  "sap-unavailable",
  "sap-secure-storage-unavailable",
  "sap-invalid",
] as const

export const RsmError = Schema.Struct({
  code: Schema.Literals(rsmErrorCodes),
  message: Schema.optionalKey(Schema.String),
})

export type RsmError = typeof RsmError.Type

export const RsmAccount = Schema.Struct({
  userId: Schema.String,
  username: Schema.String,
  displayName: Schema.String,
  isPlatformAdmin: Schema.Boolean,
  mustChangePassword: Schema.Boolean,
})

export type RsmAccount = typeof RsmAccount.Type

export const RsmTenant = Schema.Struct({
  id: Schema.String,
  code: Schema.String,
  name: Schema.String,
})

export type RsmTenant = typeof RsmTenant.Type

// The selected tenant's role permission summary, as the current `/auth/context` answer describes it. An empty
// `verified` list is a real answer ("this tenant returned 0 role permission items"), never a failure.
export const RsmPermission = Schema.Union([
  Schema.Struct({
    status: Schema.Literal("unavailable"),
    reason: Schema.Literals(["no-tenant", "no-selection", "password-change"]),
  }),
  Schema.Struct({ status: Schema.Literal("loading"), tenantId: Schema.String }),
  Schema.Struct({
    status: Schema.Literal("verified"),
    tenantId: Schema.String,
    permissions: Schema.Array(Schema.String),
    authorizationMode: Schema.NullOr(Schema.String),
  }),
  Schema.Struct({ status: Schema.Literal("failed"), tenantId: Schema.String, failure: RsmFailure }),
])

export type RsmPermission = typeof RsmPermission.Type

// Why the managed default model could not be used. Authentication expiry signs the account out instead.
export const rsmModelFailureCodes = [
  /** The server refuses the distribution itself: the feature is off there, or this identity has no model use. */
  "model-forbidden",
  /** The server has no legal default model for this tenant. */
  "model-unavailable",
  /** The answer names a protocol this client cannot execute with a packaged adapter. */
  "model-protocol-unsupported",
  /** The answer is malformed or carries a masked placeholder instead of a real key. */
  "model-invalid",
  /** The request never reached the server or the answer did not arrive. */
  "model-network",
] as const

export type RsmModelFailureCode = (typeof rsmModelFailureCodes)[number]

export const RsmModelFailure = Schema.Struct({
  code: Schema.Literals(rsmModelFailureCodes),
  message: Schema.optionalKey(Schema.String),
})

export type RsmModelFailure = typeof RsmModelFailure.Type

/**
 * The managed model, as every window may know it: names and a phase, never the key.
 *
 * `loading` and `failed` can carry the summary of the last snapshot kept for the same tenant, because a network
 * failure keeps the active model usable while it is retried.
 */
export const RsmModelStatus = Schema.Union([
  Schema.Struct({ status: Schema.Literal("idle") }),
  Schema.Struct({
    status: Schema.Literal("loading"),
    tenantId: Schema.String,
    refresh: Schema.Boolean,
    providerName: Schema.optionalKey(Schema.String),
    modelName: Schema.optionalKey(Schema.String),
  }),
  Schema.Struct({
    status: Schema.Literal("ready"),
    tenantId: Schema.String,
    providerId: Schema.String,
    providerName: Schema.String,
    modelId: Schema.String,
    modelName: Schema.String,
    protocol: RsmModel.Protocol,
  }),
  Schema.Struct({
    status: Schema.Literal("failed"),
    tenantId: Schema.String,
    failure: RsmModelFailure,
    providerName: Schema.optionalKey(Schema.String),
    modelName: Schema.optionalKey(Schema.String),
  }),
])

export type RsmModelStatus = typeof RsmModelStatus.Type

const rsmAgentStatuses = [
  "ready",
  "expired",
  "forbidden",
  "unavailable",
  "runtime-missing",
  "incompatible",
  "model-unavailable",
  "changed",
  "missing",
  "failed",
] as const

/**
 * What every window may know about the enterprise account. It carries no credential, no authorization code and no
 * PKCE verifier: the main process keeps those.
 */
export const RsmStatus = Schema.Struct({
  chatSync: Schema.optionalKey(RsmSync.Status),
  /** Whether the optional enterprise settings are enabled. */
  enabled: Schema.Boolean,
  /** The rsmagent origin this window talks to; the sign-in screen shows and edits it. */
  origin: Schema.String,
  installed: Schema.optionalKey(Schema.Array(Schema.Struct({ id: Schema.String, name: Schema.String }))),
  /** Absent while login or tenant refresh is checking installed agents. */
  launchPermissions: Schema.optionalKey(
    Schema.Array(Schema.Struct({ id: Schema.String, status: Schema.Literals(rsmAgentStatuses) })),
  ),
  runtimes: Schema.optionalKey(
    Schema.Array(
      Schema.Struct({
        key: Schema.String,
        url: Schema.String,
        directory: Schema.String,
        name: Schema.String,
        agentId: Schema.optionalKey(Schema.String),
      }),
    ),
  ),
  phase: Schema.Literals(["signed-out", "authorizing", "verifying", "signed-in"]),
  account: Schema.NullOr(RsmAccount),
  tenants: Schema.Array(RsmTenant),
  tenantId: Schema.NullOr(Schema.String),
  permission: Schema.NullOr(RsmPermission),
  /** Whether the managed default model is synced after sign-in. */
  modelSync: Schema.Boolean,
  /** The managed default model phase; carries no credential. */
  model: RsmModelStatus,
  /** Why the account is not verified, or why the last verification failed. */
  failure: Schema.NullOr(RsmFailure),
  /** The user signed out, but the server did not confirm revoking the native session. */
  remoteLogoutUnconfirmed: Schema.Boolean,
})

export type RsmStatus = typeof RsmStatus.Type

export const RsmGetStatus = Rpc.make("RsmGetStatus", { success: RsmStatus })

const rsmSapServerIDs = ["abap", "pyrfc"] as const

const rsmSapServerStates = ["stopped", "starting", "running", "failed", "external"] as const

/** One local SAP MCP gateway the desktop supervises. `external` means its port is already served by another process. */
export const RsmSapServer = Schema.Struct({
  id: Schema.Literals(rsmSapServerIDs),
  url: Schema.String,
  status: Schema.Literals(rsmSapServerStates),
  detail: Schema.optionalKey(Schema.String),
})

export type RsmSapServer = typeof RsmSapServer.Type

/**
 * The SAP connection and gateway settings every window may know. The SAP password is never part of this: `hasPassword`
 * only reports whether the main process holds one.
 */
export const RsmSapSettings = Schema.Struct({
  enabled: Schema.Boolean,
  /** The local `rsmCode` checkout that holds `sap-connect`. */
  root: Schema.String,
  /** Whether `root` holds both gateway start scripts. */
  configured: Schema.Boolean,
  abapPort: Schema.Int,
  pyrfcPort: Schema.Int,
  host: Schema.String,
  port: Schema.Int,
  sysnr: Schema.String,
  client: Schema.String,
  user: Schema.String,
  hasPassword: Schema.Boolean,
  https: Schema.Boolean,
  insecure: Schema.Boolean,
  language: Schema.String,
  /** Agent ids or names that receive the SAP MCP tools. */
  agents: Schema.Array(Schema.String),
})

export type RsmSapSettings = typeof RsmSapSettings.Type

export const RsmSapStatus = Schema.Struct({
  settings: RsmSapSettings,
  servers: Schema.Array(RsmSapServer),
})

export type RsmSapStatus = typeof RsmSapStatus.Type

/** A partial update. An absent field is unchanged; `password: ""` clears the stored one. */
export const RsmSapUpdate = Schema.Struct({
  enabled: Schema.optionalKey(Schema.Boolean),
  root: Schema.optionalKey(Schema.String),
  abapPort: Schema.optionalKey(Schema.Int),
  pyrfcPort: Schema.optionalKey(Schema.Int),
  host: Schema.optionalKey(Schema.String),
  port: Schema.optionalKey(Schema.Int),
  sysnr: Schema.optionalKey(Schema.String),
  client: Schema.optionalKey(Schema.String),
  user: Schema.optionalKey(Schema.String),
  password: Schema.optionalKey(Schema.String),
  https: Schema.optionalKey(Schema.Boolean),
  insecure: Schema.optionalKey(Schema.Boolean),
  language: Schema.optionalKey(Schema.String),
  agents: Schema.optionalKey(Schema.Array(Schema.String)),
})

export type RsmSapUpdate = typeof RsmSapUpdate.Type

export const RsmGetSapStatus = Rpc.make("RsmGetSapStatus", { success: RsmSapStatus })

export const RsmSetSapConfig = Rpc.make("RsmSetSapConfig", {
  payload: RsmSapUpdate,
  success: RsmSapStatus,
  error: RsmError,
})

export const RsmRestartSap = Rpc.make("RsmRestartSap", { success: RsmSapStatus, error: RsmError })

export const RsmWorkbenchAgent = Schema.Struct({
  id: Schema.NonEmptyString,
  name: Schema.String,
  description: Schema.String,
  avatar: Schema.NullOr(Schema.String),
  tags: Schema.Array(Schema.String),
  canChat: Schema.Boolean,
})

export const RsmWorkbench = Schema.Union([
  Schema.Struct({
    status: Schema.Literal("ready"),
    agents: Schema.Array(RsmWorkbenchAgent),
    installed: Schema.Array(Schema.String),
  }),
  Schema.Struct({ status: Schema.Literals(["failed", "forbidden", "expired"]) }),
])

export type RsmWorkbench = typeof RsmWorkbench.Type

export const RsmListWorkbench = Rpc.make("RsmListWorkbench", { success: RsmWorkbench })

/** One tool the agent's server manifest declares. Only a `local` execution can run on this desktop. */
export const RsmCatalogTool = Schema.Struct({
  id: Schema.NonEmptyString,
  required: Schema.Boolean,
  execution: Schema.String,
  compatibility: Schema.String,
})

export type RsmCatalogTool = typeof RsmCatalogTool.Type

/** One skill the agent's server manifest declares, as the enterprise runtime installs it. */
export const RsmCatalogSkill = Schema.Struct({
  id: Schema.NonEmptyString,
  name: Schema.String,
  description: Schema.String,
  required: Schema.Boolean,
  platform: Schema.String,
  dependencies: Schema.Array(Schema.String),
  /** Dependencies the manifest itself reports as missing on this platform. */
  missing: Schema.Array(Schema.String),
  files: Schema.Int,
})

export type RsmCatalogSkill = typeof RsmCatalogSkill.Type

/**
 * What the server declares for one installed agent, plus the MCP servers this desktop connects for it.
 *
 * Reading the server again on every request is what keeps the list in sync: a skill or tool the server adds shows
 * without reinstalling, and the saved manifest only stands in when the server could not be reached.
 */
export const RsmCatalogAgent = Schema.Struct({
  id: Schema.NonEmptyString,
  name: Schema.String,
  tools: Schema.Array(RsmCatalogTool),
  skills: Schema.Array(RsmCatalogSkill),
  /** MCP server names the desktop binds, so their tools reach the agent without being in the server's catalog. */
  mcp: Schema.Array(Schema.String),
  /** Whether the manifest enumerates every tool. A false answer means the server declares the list incomplete. */
  toolsEnumerated: Schema.Boolean,
  /** Skills the server withheld from this desktop. */
  withheld: Schema.Array(Schema.String),
  /** Skills the server rejected while building the manifest. */
  invalid: Schema.Array(Schema.Struct({ id: Schema.String, code: Schema.String })),
})

export type RsmCatalogAgent = typeof RsmCatalogAgent.Type

export const RsmAgentCatalog = Schema.Union([
  Schema.Struct({ status: Schema.Literal("ready"), agents: Schema.Array(RsmCatalogAgent) }),
  Schema.Struct({ status: Schema.Literals(["expired", "forbidden", "unavailable", "failed"]) }),
])

export type RsmAgentCatalog = typeof RsmAgentCatalog.Type

export const RsmGetAgentCatalog = Rpc.make("RsmGetAgentCatalog", { success: RsmAgentCatalog })

export const RsmAgentRequest = Schema.Struct({
  origin: Schema.String,
  userId: Schema.NonEmptyString,
  tenantId: Schema.NonEmptyString,
  id: Schema.NonEmptyString,
  action: Schema.Literals(["install", "launch"]),
})

export type RsmAgentRequest = typeof RsmAgentRequest.Type

export const RsmAgentResult = Schema.Union([
  Schema.Struct({ status: Schema.Literal("ready"), localId: Schema.NonEmptyString, server: Schema.NonEmptyString }),
  Schema.Struct({
    status: Schema.Literals([
      "expired",
      "forbidden",
      "unavailable",
      "runtime-missing",
      "incompatible",
      "model-unavailable",
      "changed",
      "missing",
      "failed",
    ]),
  }),
])

export type RsmAgentResult = typeof RsmAgentResult.Type

export const RsmAgentAction = Rpc.make("RsmAgentAction", { payload: RsmAgentRequest, success: RsmAgentResult })

export const RsmGetAgentAvatar = Rpc.make("RsmGetAgentAvatar", {
  payload: { id: Schema.NonEmptyString },
  success: Schema.NullOr(Schema.String),
})

/** Point the account at another rsmagent origin. Only allowed while no session is established. */
export const RsmSetServer = Rpc.make("RsmSetServer", {
  payload: { origin: Schema.String },
  success: RsmStatus,
  error: RsmError,
})

export const RsmLogin = Rpc.make("RsmLogin", { success: RsmStatus, error: RsmError })

export const RsmCancelLogin = Rpc.make("RsmCancelLogin", { success: RsmStatus, error: RsmError })

export const RsmSelectTenant = Rpc.make("RsmSelectTenant", {
  payload: { tenantId: Schema.String },
  success: RsmStatus,
  error: RsmError,
})

export const RsmRevalidate = Rpc.make("RsmRevalidate", { success: RsmStatus, error: RsmError })

/** Re-read the managed default model for the verified tenant, or retry after a failure. */
export const RsmRefreshModel = Rpc.make("RsmRefreshModel", { success: RsmStatus, error: RsmError })

export const RsmLogout = Rpc.make("RsmLogout", { success: RsmStatus, error: RsmError })

export const RsmRpcs = RpcGroup.make(
  RsmGetStatus,
  RsmListWorkbench,
  RsmGetAgentCatalog,
  RsmAgentAction,
  RsmGetAgentAvatar,
  RsmSetServer,
  RsmLogin,
  RsmCancelLogin,
  RsmSelectTenant,
  RsmRevalidate,
  RsmRefreshModel,
  RsmLogout,
  RsmGetSapStatus,
  RsmSetSapConfig,
  RsmRestartSap,
)
