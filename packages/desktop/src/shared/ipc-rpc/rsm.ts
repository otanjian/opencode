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

export const RsmSapIssue = Schema.Literals([
  "source",
  "network",
  "expired",
  "denied",
  "platform",
  "integrity",
  "storage",
  "dependency",
  "port",
  "gateway",
  "credentials",
  "missing",
])

export type RsmSapIssue = typeof RsmSapIssue.Type

export const RsmSapAction = Schema.Literals([
  "install",
  "update",
  "start",
  "stop",
  "restart",
  "retry",
  "external",
  "import",
  "uninstall",
])

export type RsmSapAction = typeof RsmSapAction.Type

const rsmSapServerIDs = ["abap", "pyrfc"] as const

const rsmSapServerStates = ["stopped", "starting", "running", "failed", "detected", "external"] as const

const connection = {
  gateway: Schema.Literals(rsmSapServerIDs),
  address: Schema.String,
  sysnr: Schema.String,
  client: Schema.String,
  user: Schema.String,
  language: Schema.String,
  verifySSL: Schema.Boolean,
}

export const RsmSapInput = Schema.Struct({ ...connection, password: Schema.optionalKey(Schema.String) })

export type RsmSapInput = typeof RsmSapInput.Type

export const RsmSapResult = Schema.Literals(["adt", "pyrfc", "failed", "timeout"])

export type RsmSapResult = typeof RsmSapResult.Type

/** Only an explicitly accepted, verified gateway is external. */
export const RsmSapServer = Schema.Struct({
  id: Schema.Literals(rsmSapServerIDs),
  status: Schema.Literals(rsmSapServerStates),
  connection: Schema.optionalKey(Schema.Struct({ ...connection, hasPassword: Schema.Boolean })),
  issue: Schema.optionalKey(RsmSapIssue),
})

export type RsmSapServer = typeof RsmSapServer.Type

/** Repository paths, gateway endpoints and encrypted credentials stay in the main process. */
export const RsmSapSettings = Schema.Struct({
  enabled: Schema.Boolean,
  configured: Schema.Boolean,
  /** Additional exact agent IDs that receive the SAP MCP tools. */
  agents: Schema.Array(Schema.String),
})

export type RsmSapSettings = typeof RsmSapSettings.Type

export const RsmSapStatus = Schema.Struct({
  scope: Schema.String,
  component: Schema.Literals(["none", "managed", "local"]),
  version: Schema.optionalKey(Schema.String),
  legacy: Schema.Boolean,
  restartRequired: Schema.Boolean,
  operation: Schema.optionalKey(RsmSapAction),
  issue: Schema.optionalKey(RsmSapIssue),
  settings: RsmSapSettings,
  servers: Schema.Array(RsmSapServer),
})

export type RsmSapStatus = typeof RsmSapStatus.Type

/** Only the selected connection and the explicit startup preference are editable from a window. */
export const RsmSapUpdate = Schema.Struct({
  connection: Schema.optionalKey(RsmSapInput),
  enabled: Schema.optionalKey(Schema.Boolean),
})

export type RsmSapUpdate = typeof RsmSapUpdate.Type

export const RsmGetSapStatus = Rpc.make("RsmGetSapStatus", { success: RsmSapStatus })

export const RsmSetSapConfig = Rpc.make("RsmSetSapConfig", {
  payload: { scope: Schema.String, update: RsmSapUpdate },
  success: RsmSapStatus,
  error: RsmError,
})

export const RsmTestSapConnection = Rpc.make("RsmTestSapConnection", {
  payload: { scope: Schema.String, input: RsmSapInput },
  success: RsmSapResult,
  error: RsmError,
})

export const RsmControlSap = Rpc.make("RsmControlSap", {
  payload: {
    scope: Schema.String,
    action: RsmSapAction,
    gateway: Schema.optionalKey(Schema.Literals(rsmSapServerIDs)),
  },
  success: RsmSapStatus,
  error: RsmError,
})

export const RsmWorkbenchAgent = Schema.Struct({
  id: Schema.NonEmptyString,
  name: Schema.String,
  description: Schema.String,
  avatar: Schema.NullOr(Schema.String),
  tags: Schema.Array(Schema.String),
  canChat: Schema.Boolean,
  sap: Schema.optionalKey(Schema.Boolean),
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

const catalogStatus = Schema.Literals(["loading", "refreshing", "ready", "forbidden", "failed", "unavailable"])

export const RsmCatalogSection = Schema.Literals(["skills", "tools"])

export type RsmCatalogSection = typeof RsmCatalogSection.Type

export const RsmCatalogTool = Schema.Struct({
  id: Schema.NonEmptyString,
  name: Schema.String,
  description: Schema.String,
  explicit: Schema.Boolean,
})

export type RsmCatalogTool = typeof RsmCatalogTool.Type

export const RsmCatalogSkill = Schema.Struct({
  id: Schema.NonEmptyString,
  name: Schema.String,
  description: Schema.String,
  source: Schema.Literals(["public_builtin", "shared"]),
  state: Schema.Literals(["syncing", "synced", "catalog-only", "disabled", "failed"]),
})

export type RsmCatalogSkill = typeof RsmCatalogSkill.Type

export const RsmAgentCatalog = Schema.Union([
  Schema.Struct({
    status: Schema.Literal("ready"),
    skills: Schema.Struct({ status: catalogStatus, items: Schema.Array(RsmCatalogSkill) }),
    tools: Schema.Struct({ status: catalogStatus, items: Schema.Array(RsmCatalogTool) }),
  }),
  Schema.Struct({ status: Schema.Literals(["expired", "forbidden", "unavailable", "failed"]) }),
])

export type RsmAgentCatalog = typeof RsmAgentCatalog.Type

export const RsmGetAgentCatalog = Rpc.make("RsmGetAgentCatalog", {
  payload: Schema.Struct({ refresh: Schema.optional(RsmCatalogSection) }),
  success: RsmAgentCatalog,
})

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
  RsmTestSapConnection,
  RsmControlSap,
)
