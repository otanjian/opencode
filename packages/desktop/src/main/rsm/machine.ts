import { RsmModel } from "@opencode/schema/rsm-model"
import type {
  RsmAccount,
  RsmFailure,
  RsmModelFailure,
  RsmModelStatus,
  RsmPermission,
  RsmStatus,
  RsmTenant,
} from "../../shared/ipc-rpc/rsm"

/**
 * The enterprise account lifecycle of the desktop main process.
 *
 * One discriminated union holds the account, the verified tenant selection and the operation in flight. `attempt`
 * names that operation, so a result for a cancelled or superseded attempt is dropped instead of published. The token
 * lives inside the `authorizing` and `signed-in` variants and is removed from every snapshot the renderer sees.
 */
export type State =
  | {
      readonly status: "signed-out"
      readonly attempt: number
      readonly failure?: RsmFailure
      readonly remoteLogoutUnconfirmed?: boolean
    }
  | {
      readonly status: "authorizing"
      /** `browser` waits for the loopback callback; `verifying` holds the exchanged token until `/auth/me` succeeds. */
      readonly stage: "browser" | "verifying"
      readonly attempt: number
      readonly token?: string
    }
  | {
      readonly status: "signed-in"
      readonly attempt: number
      readonly token: string
      readonly account: RsmAccount
      readonly tenants: readonly RsmTenant[]
      readonly tenantId: string | null
      readonly permission: Permission
      /** The managed default model for this identity; the key inside stays in this process. */
      readonly model: Model
      /** Monotonic id of the last model read, separate from the account attempt it must not disturb. */
      readonly modelAttempt: number
      /** The last account read failed without ending the session (network, 503 or a malformed answer). */
      readonly failure?: RsmFailure
    }

/** The selected tenant's permission summary. Only a successful `/auth/context` answer produces `verified`. */
export type Permission =
  | { readonly status: "unavailable"; readonly reason: "no-tenant" | "no-selection" | "password-change" }
  | { readonly status: "loading"; readonly tenantId: string }
  | {
      readonly status: "verified"
      readonly tenantId: string
      readonly permissions: readonly string[]
      readonly authorizationMode: string | null
    }
  | { readonly status: "failed"; readonly tenantId: string; readonly failure: RsmFailure }

/**
 * The managed model phase inside a signed-in account.
 *
 * A successful snapshot is kept through a retry so the last usable model stays selectable while the answer is
 * re-fetched. `previous` is only ever the snapshot of the same tenant.
 */
export type Model =
  | { readonly status: "idle" }
  | {
      readonly status: "loading"
      readonly tenantId: string
      readonly refresh: boolean
      readonly previous?: RsmModel.Managed
    }
  | { readonly status: "ready"; readonly tenantId: string; readonly config: RsmModel.Managed }
  | {
      readonly status: "failed"
      readonly tenantId: string
      readonly failure: RsmModelFailure
      readonly previous?: RsmModel.Managed
    }

export type Event =
  | { readonly type: "login.requested" }
  | { readonly type: "login.cancelled" }
  | { readonly type: "authorization.received"; readonly attempt: number; readonly token: string }
  | { readonly type: "authorization.failed"; readonly attempt: number; readonly failure: RsmFailure }
  | {
      readonly type: "account.received"
      readonly attempt: number
      readonly account: RsmAccount
      readonly tenants: readonly RsmTenant[]
    }
  | { readonly type: "account.failed"; readonly attempt: number; readonly failure: RsmFailure }
  | { readonly type: "tenant.selected"; readonly tenantId: string }
  | {
      readonly type: "permissions.received"
      readonly attempt: number
      readonly tenantId: string
      readonly permissions: readonly string[]
      readonly authorizationMode: string | null
    }
  | {
      readonly type: "permissions.failed"
      readonly attempt: number
      readonly tenantId: string
      readonly failure: RsmFailure
    }
  | { readonly type: "revalidate.requested" }
  | { readonly type: "model.sync-requested" }
  | { readonly type: "model.refresh-requested" }
  | {
      readonly type: "model.received"
      readonly attempt: number
      readonly tenantId: string
      readonly config: RsmModel.Managed
    }
  | {
      readonly type: "model.failed"
      readonly attempt: number
      readonly tenantId: string
      readonly failure: RsmModelFailure
    }
  | {
      readonly type: "account.refreshed"
      readonly attempt: number
      readonly account: RsmAccount
      readonly tenants: readonly RsmTenant[]
    }
  | { readonly type: "logout.requested" }
  | { readonly type: "logout.settled"; readonly attempt: number; readonly confirmed: boolean }

/**
 * Side effects the driver at the edge performs. They carry the token of the attempt that needs it, so the driver
 * never reads a credential out of the machine.
 */
export type Command =
  | { readonly type: "authorize"; readonly attempt: number }
  | {
      readonly type: "cancel-authorization"
      readonly attempt: number
      /** A token the attempt already exchanged is revoked on the origin that issued it. */
      readonly token?: string
    }
  | { readonly type: "read-account"; readonly attempt: number; readonly token: string }
  | { readonly type: "read-permissions"; readonly attempt: number; readonly token: string; readonly tenantId: string }
  | { readonly type: "read-model"; readonly attempt: number; readonly token: string; readonly tenantId: string }
  | { readonly type: "cancel-model" }
  | { readonly type: "apply-model"; readonly config: RsmModel.Managed }
  | { readonly type: "clear-model" }
  | { readonly type: "revoke"; readonly attempt: number; readonly token: string }

export type Transition = { readonly state: State; readonly commands: readonly Command[] }

export function initialState(): State {
  return { status: "signed-out", attempt: 0 }
}

const NONE: readonly Command[] = Object.freeze([])

function unchanged(state: State): Transition {
  return { state, commands: NONE }
}

export function transition(state: State, event: Event): Transition {
  if (event.type === "login.requested") return loginRequested(state)

  if (event.type === "login.cancelled") return loginCancelled(state)

  if (event.type === "authorization.received") return authorizationReceived(state, event)

  if (event.type === "authorization.failed") return authorizationFailed(state, event)

  if (event.type === "account.received") return accountReceived(state, event)

  if (event.type === "account.failed") return accountFailed(state, event)

  if (event.type === "tenant.selected") return tenantSelected(state, event)

  if (event.type === "permissions.received") return permissionsReceived(state, event)

  if (event.type === "permissions.failed") return permissionsFailed(state, event)

  if (event.type === "revalidate.requested") return revalidateRequested(state)

  if (event.type === "model.sync-requested") return modelRequested(state, false)

  if (event.type === "model.refresh-requested") return modelRequested(state, true)

  if (event.type === "model.received") return modelReceived(state, event)

  if (event.type === "model.failed") return modelFailed(state, event)

  if (event.type === "account.refreshed") return accountRefreshed(state, event)

  if (event.type === "logout.requested") return logoutRequested(state)

  if (event.type === "logout.settled") return logoutSettled(state, event)

  return unchanged(state)
}

function loginRequested(state: State): Transition {
  if (state.status !== "signed-out") return unchanged(state)

  const attempt = state.attempt + 1

  return {
    state: { status: "authorizing", stage: "browser", attempt },
    commands: [{ type: "authorize", attempt }],
  }
}

function loginCancelled(state: State): Transition {
  if (state.status !== "authorizing") return unchanged(state)

  return {
    state: { status: "signed-out", attempt: state.attempt + 1 },
    commands: [{ type: "cancel-authorization", attempt: state.attempt, token: state.token }],
  }
}

function authorizationReceived(
  state: State,
  event: Extract<Event, { type: "authorization.received" }>,
): Transition {
  if (state.status !== "authorizing" || state.stage !== "browser" || state.attempt !== event.attempt) return unchanged(state)

  return {
    state: { status: "authorizing", stage: "verifying", attempt: state.attempt, token: event.token },
    commands: [{ type: "read-account", attempt: state.attempt, token: event.token }],
  }
}

function authorizationFailed(state: State, event: Extract<Event, { type: "authorization.failed" }>): Transition {
  if (state.status !== "authorizing" || state.attempt !== event.attempt) return unchanged(state)

  return {
    state: { status: "signed-out", attempt: state.attempt + 1, failure: event.failure },
    commands: state.token ? [{ type: "revoke", attempt: state.attempt, token: state.token }] : NONE,
  }
}

function accountReceived(state: State, event: Extract<Event, { type: "account.received" }>): Transition {
  if (state.status !== "authorizing" || state.stage !== "verifying" || state.attempt !== event.attempt || !state.token)
    return unchanged(state)

  const tenants = event.tenants
  // A single tenant is selected without asking; with several the user chooses, and zero stays without one.
  const tenantId = event.account.mustChangePassword || tenants.length !== 1 ? null : tenants[0].id
  const permission = initialStatePermission(event.account, tenants, tenantId)
  const attempt = state.attempt + 1

  return {
    state: {
      status: "signed-in",
      attempt,
      token: state.token,
      account: event.account,
      tenants,
      tenantId,
      permission,
      model: { status: "idle" },
      modelAttempt: 0,
    },
    commands: tenantId
      ? [{ type: "read-permissions", attempt, token: state.token, tenantId }]
      : NONE,
  }
}

function accountFailed(state: State, event: Extract<Event, { type: "account.failed" }>): Transition {
  if (state.attempt !== event.attempt) return unchanged(state)

  if (state.status === "authorizing")
    return {
      state: { status: "signed-out", attempt: state.attempt + 1, failure: event.failure },
      commands: state.token ? [{ type: "revoke", attempt: state.attempt, token: state.token }] : NONE,
    }

  if (state.status !== "signed-in") return unchanged(state)

  // A session that no longer exists, a disabled account and a password change stop the verified context.
  if (
    event.failure.code === "session-expired" ||
    event.failure.code === "account-disabled" ||
    event.failure.code === "password-change-required"
  )
    return {
      state: { status: "signed-out", attempt: state.attempt + 1, failure: event.failure },
      commands: released(state.model),
    }

  return {
    state: {
      ...state,
      failure: event.failure,
      permission:
        state.permission.status === "loading"
          ? { status: "failed", tenantId: state.permission.tenantId, failure: event.failure }
          : state.permission,
    },
    commands: NONE,
  }
}

function tenantSelected(state: State, event: Extract<Event, { type: "tenant.selected" }>): Transition {
  if (state.status !== "signed-in") return unchanged(state)

  if (!state.tenants.some((tenant) => tenant.id === event.tenantId)) return unchanged(state)

  if (state.tenantId === event.tenantId && state.permission.status !== "failed") return unchanged(state)

  const attempt = state.attempt + 1
  const switched = state.tenantId !== event.tenantId

  return {
    state: {
      ...state,
      attempt,
      tenantId: event.tenantId,
      failure: undefined,
      permission: { status: "loading", tenantId: event.tenantId },
      model: switched ? { status: "idle" } : state.model,
    },
    commands: [
      ...(switched ? released(state.model) : NONE),
      { type: "read-permissions", attempt, token: state.token, tenantId: event.tenantId },
    ],
  }
}

function permissionsReceived(
  state: State,
  event: Extract<Event, { type: "permissions.received" }>,
): Transition {
  if (state.status !== "signed-in" || state.attempt !== event.attempt) return unchanged(state)

  if (state.permission.status !== "loading" || state.permission.tenantId !== event.tenantId) return unchanged(state)

  return {
    state: {
      ...state,
      permission: {
        status: "verified",
        tenantId: event.tenantId,
        permissions: event.permissions,
        authorizationMode: event.authorizationMode,
      },
    },
    commands: NONE,
  }
}

function permissionsFailed(state: State, event: Extract<Event, { type: "permissions.failed" }>): Transition {
  if (state.status !== "signed-in" || state.attempt !== event.attempt) return unchanged(state)

  if (state.permission.status !== "loading" || state.permission.tenantId !== event.tenantId) return unchanged(state)

  if (event.failure.code === "session-expired")
    return {
      state: { status: "signed-out", attempt: state.attempt + 1, failure: event.failure },
      commands: released(state.model),
    }

  const permission = { status: "failed", tenantId: event.tenantId, failure: event.failure } as const

  // Losing the membership invalidates the tenant list too, so read the account again and leave the removed tenant out.
  if (event.failure.code === "membership-revoked") {
    const attempt = state.attempt + 1

    return {
      state: { ...state, attempt, permission, model: { status: "idle" } },
      commands: [
        ...released(state.model),
        { type: "read-account", attempt, token: state.token },
      ],
    }
  }

  // A tenant whose permission no longer verifies must not keep an executable key, even for a transient failure.
  return { state: { ...state, permission, model: { status: "idle" } }, commands: released(state.model) }
}

function revalidateRequested(state: State): Transition {
  if (state.status !== "signed-in") return unchanged(state)

  const attempt = state.attempt + 1

  const permission: Permission = state.tenantId
    ? { status: "loading", tenantId: state.tenantId }
    : { status: "unavailable", reason: state.tenants.length ? "no-selection" : "no-tenant" }

  const model = cancelLoading(state.model)

  return {
    state: { ...state, attempt, failure: undefined, permission, model },
    commands: [
      ...(state.model.status === "loading" ? [{ type: "cancel-model" as const }] : NONE),
      { type: "read-account", attempt, token: state.token },
    ],
  }
}

function accountRefreshed(state: State, event: Extract<Event, { type: "account.refreshed" }>): Transition {
  if (state.status !== "signed-in" || state.attempt !== event.attempt) return unchanged(state)

  // A refreshed account is still the same signed-in user in normal operation. A different identity must not inherit
  // the previous user's executable snapshot.
  const sameIdentity = event.account.userId === state.account.userId

  const tenantId =
    state.tenantId && event.tenants.some((tenant) => tenant.id === state.tenantId) ? state.tenantId : null

  if (!tenantId)
    return {
      state: {
        ...state,
        account: event.account,
        tenants: event.tenants,
        tenantId: null,
        permission: initialStatePermission(event.account, event.tenants, null),
        model: { status: "idle" },
      },
      commands: released(state.model),
    }

  // A removed tenant is never queried; a kept one is verified again with the refreshed account.
  const attempt = state.attempt + 1
  const loading = state.model.status === "loading"

  return {
    state: {
      ...state,
      attempt,
      account: event.account,
      tenants: event.tenants,
      tenantId,
      permission: { status: "loading", tenantId },
      model: sameIdentity ? cancelLoading(state.model) : { status: "idle" },
    },
    commands: [
      ...(sameIdentity
        ? loading
          ? [{ type: "cancel-model" as const }]
          : NONE
        : released(state.model)),
      { type: "read-permissions", attempt, token: state.token, tenantId },
    ],
  }
}

function logoutRequested(state: State): Transition {
  if (state.status === "authorizing")
    return {
      state: { status: "signed-out", attempt: state.attempt + 1 },
      commands: [{ type: "cancel-authorization", attempt: state.attempt, token: state.token }],
    }

  if (state.status !== "signed-in") return unchanged(state)

  const attempt = state.attempt + 1

  // Local state goes at once; the driver reports whether the server confirmed the revocation.
  return {
    state: { status: "signed-out", attempt },
    commands: [...released(state.model), { type: "revoke", attempt, token: state.token }],
  }
}

function logoutSettled(state: State, event: Extract<Event, { type: "logout.settled" }>): Transition {
  if (state.status !== "signed-out" || state.attempt !== event.attempt) return unchanged(state)

  if (event.confirmed) return unchanged(state)

  return { state: { ...state, remoteLogoutUnconfirmed: true }, commands: NONE }
}

function initialStatePermission(
  account: RsmAccount,
  tenants: readonly RsmTenant[],
  tenantId: string | null,
): Permission {
  if (account.mustChangePassword) return { status: "unavailable", reason: "password-change" }

  if (tenantId) return { status: "loading", tenantId }

  return { status: "unavailable", reason: tenants.length ? "no-selection" : "no-tenant" }
}

function modelRequested(state: State, refresh: boolean): Transition {
  if (state.status !== "signed-in" || !state.tenantId || state.permission.status !== "verified") return unchanged(state)

  const tenantId = state.tenantId

  // One request per identity: a duplicate trigger joins the request already in flight. A verified tenant always reads
  // again, so revalidation replaces a stale default while the previous snapshot stays usable until the answer arrives.
  if (state.model.status === "loading") return unchanged(state)

  if (state.model.status === "failed" && state.model.tenantId !== tenantId) return unchanged(state)

  const previous = previousSnapshot(state.model)
  const attempt = state.modelAttempt + 1

  return {
    state: { ...state, modelAttempt: attempt, model: { status: "loading", tenantId, refresh, previous } },
    commands: [{ type: "read-model", attempt, token: state.token, tenantId }],
  }
}

/** The same tenant's last successful snapshot, kept through a retry. */
function previousSnapshot(model: Model): RsmModel.Managed | undefined {
  if (model.status === "ready") return model.config

  if (model.status === "failed") return model.previous

  return undefined
}

function modelReceived(state: State, event: Extract<Event, { type: "model.received" }>): Transition {
  if (state.status !== "signed-in" || state.modelAttempt !== event.attempt) return unchanged(state)

  if (state.permission.status !== "verified" || state.permission.tenantId !== event.tenantId) return unchanged(state)

  if (state.model.status !== "loading" || state.model.tenantId !== event.tenantId) return unchanged(state)

  // A response for another account or tenant is not this identity's model; never install it.
  if (event.config.tenant_id !== event.tenantId || event.config.user_id !== state.account.userId)
    return {
      state: {
        ...state,
        model: {
          status: "failed",
          tenantId: event.tenantId,
          failure: { code: "model-invalid" },
          previous: state.model.previous,
        },
      },
      commands: state.model.previous ? NONE : [{ type: "clear-model" }],
    }

  return {
    state: { ...state, model: { status: "ready", tenantId: event.tenantId, config: event.config } },
    commands: [{ type: "apply-model", config: event.config }],
  }
}

function modelFailed(state: State, event: Extract<Event, { type: "model.failed" }>): Transition {
  if (state.status !== "signed-in" || state.modelAttempt !== event.attempt) return unchanged(state)

  if (state.model.status !== "loading" || state.model.tenantId !== event.tenantId) return unchanged(state)

  // A pure transport failure keeps the same tenant's last good snapshot usable; a refusal ends it.
  const previous = event.failure.code === "model-network" ? state.model.previous : undefined

  return {
    state: { ...state, model: { status: "failed", tenantId: event.tenantId, failure: event.failure, previous } },
    commands: previous ? NONE : [{ type: "clear-model" }],
  }
}

/** Commands that release the executable snapshot and any request still in flight. */
function released(model: Model): readonly Command[] {
  if (model.status === "idle") return NONE

  return model.status === "loading" ? [{ type: "cancel-model" }, { type: "clear-model" }] : [{ type: "clear-model" }]
}

/** Stops an in-flight read without discarding the same tenant's last good snapshot. */
function cancelLoading(model: Model): Model {
  if (model.status !== "loading") return model

  if (!model.previous) return { status: "idle" }

  return { status: "ready", tenantId: model.tenantId, config: model.previous }
}

function modelSnapshot(model: Model): RsmModelStatus {
  if (model.status === "idle") return { status: "idle" }

  if (model.status === "loading")
    return model.previous
      ? {
          status: "loading",
          tenantId: model.tenantId,
          refresh: model.refresh,
          providerName: model.previous.provider.name,
          modelName: model.previous.model.name,
        }
      : { status: "loading", tenantId: model.tenantId, refresh: model.refresh }

  if (model.status === "ready")
    return {
      status: "ready",
      tenantId: model.tenantId,
      providerId: model.config.provider.id,
      providerName: model.config.provider.name,
      modelId: model.config.model.id,
      modelName: model.config.model.name,
      protocol: model.config.provider.protocol,
    }

  return model.previous
    ? {
        status: "failed",
        tenantId: model.tenantId,
        failure: model.failure,
        providerName: model.previous.provider.name,
        modelName: model.previous.model.name,
      }
    : { status: "failed", tenantId: model.tenantId, failure: model.failure }
}

/** The renderer's view: no token, no authorization code, no verifier. */
export function snapshot(state: State): Omit<RsmStatus, "origin" | "enabled" | "modelSync"> {
  const base = {
    account: null,
    tenants: [],
    tenantId: null,
    permission: null,
    model: { status: "idle" as const },
    failure: null,
    remoteLogoutUnconfirmed: false,
  }

  if (state.status === "signed-out")
    return {
      ...base,
      phase: "signed-out",
      failure: state.failure ?? null,
      remoteLogoutUnconfirmed: !!state.remoteLogoutUnconfirmed,
    }

  if (state.status === "authorizing")
    return { ...base, phase: state.stage === "verifying" ? "verifying" : "authorizing" }

  return {
    ...base,
    phase: "signed-in",
    account: state.account,
    tenants: [...state.tenants],
    tenantId: state.tenantId,
    permission: permissionSnapshot(state.permission),
    model: modelSnapshot(state.model),
    failure: state.failure ?? null,
  }
}

function permissionSnapshot(permission: Permission): RsmPermission {
  if (permission.status === "verified")
    return {
      status: "verified",
      tenantId: permission.tenantId,
      permissions: [...permission.permissions],
      authorizationMode: permission.authorizationMode,
    }

  if (permission.status === "failed")
    return { status: "failed", tenantId: permission.tenantId, failure: permission.failure }

  return permission
}
