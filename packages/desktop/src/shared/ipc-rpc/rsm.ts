import { Schema } from "effect"
import { Rpc, RpcGroup } from "effect/rpc"

/** The fixed public client id the rsmagent environment registers for this app. */
export const rsmClientID = "rsmdesktop"

/** The default enterprise origin. A build may point at another one through OPENCODE_RSM_DESKTOP_ORIGIN. */
export const rsmDefaultOrigin = "https://rd.rsmxm.com.cn"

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

/**
 * What every window may know about the enterprise account. It carries no credential, no authorization code and no
 * PKCE verifier: the main process keeps those.
 */
export const RsmStatus = Schema.Struct({
  /** False while `rsm_desktop` is not explicitly enabled; the account entry stays hidden. */
  enabled: Schema.Boolean,
  /** The rsmagent origin this window talks to; the sign-in screen shows and edits it. */
  origin: Schema.String,
  installed: Schema.optionalKey(Schema.Array(Schema.Struct({ id: Schema.String, name: Schema.String }))),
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
  /** Why the account is not verified, or why the last verification failed. */
  failure: Schema.NullOr(RsmFailure),
  /** The user signed out, but the server did not confirm revoking the native session. */
  remoteLogoutUnconfirmed: Schema.Boolean,
})

export type RsmStatus = typeof RsmStatus.Type

export const RsmGetStatus = Rpc.make("RsmGetStatus", { success: RsmStatus })

export const RsmWorkbenchAgent = Schema.Struct({
  id: Schema.NonEmptyString,
  name: Schema.String,
  description: Schema.String,
  avatar: Schema.NullOr(Schema.String),
  tags: Schema.Array(Schema.String),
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

export const RsmLogout = Rpc.make("RsmLogout", { success: RsmStatus, error: RsmError })

export const RsmRpcs = RpcGroup.make(
  RsmGetStatus,
  RsmListWorkbench,
  RsmAgentAction,
  RsmGetAgentAvatar,
  RsmSetServer,
  RsmLogin,
  RsmCancelLogin,
  RsmSelectTenant,
  RsmRevalidate,
  RsmLogout,
)
