import { describe, expect, test } from "bun:test"
import { RsmModel } from "@opencode/schema/rsm-model"
import type { RsmAccount, RsmTenant } from "../../shared/ipc-rpc/rsm"
import { initialState, snapshot, transition, type Event, type State } from "./machine"

const member: RsmAccount = {
  userId: "user-1",
  username: "member",
  displayName: "Member",
  isPlatformAdmin: false,
  mustChangePassword: false,
}

const tenantA: RsmTenant = { id: "tenant-a", code: "a", name: "Tenant A" }

const tenantB: RsmTenant = { id: "tenant-b", code: "b", name: "Tenant B" }

function replay(events: readonly Event[], from: State = initialState()) {
  return events.reduce((state, event) => transition(state, event).state, from)
}

function commands(state: State, event: Event) {
  return transition(state, event).commands
}

function signedIn(tenants: readonly RsmTenant[] = [tenantA], account: RsmAccount = member) {
  const state = replay([
    { type: "login.requested" },
    { type: "authorization.received", attempt: 1, token: "token-1" },
    { type: "account.received", attempt: 1, account, tenants },
  ])

  if (state.status !== "signed-in") throw new Error(`expected a signed-in state, got ${state.status}`)

  return { state, attempt: state.attempt }
}

const managed: RsmModel.Managed = {
  protocol_version: 1,
  instance_id: "instance-1",
  user_id: "user-1",
  tenant_id: "tenant-a",
  provider: { id: "deepseek", name: "DeepSeek", protocol: "deepseek", base_url: "https://api.deepseek.test" },
  model: { id: "deepseek-chat", name: "DeepSeek Chat" },
  api_key: "sk-synthetic-model-key",
}

/** A signed-in account whose tenant permission has verified; the model slot is ready to be read. */
function verified(tenants: readonly RsmTenant[] = [tenantA]) {
  const { state } = signedIn(tenants)

  const permission = transition(state, {
    type: "permissions.received",
    attempt: state.attempt,
    tenantId: "tenant-a",
    permissions: [],
    authorizationMode: "all",
  })

  return permission.state
}

function modelLoading(from: State = verified()) {
  return transition(from, { type: "model.sync-requested" })
}

/** A verified account holding one applied snapshot for tenant A. */
function modelReady() {
  const loading = modelLoading()

  return transition(loading.state, {
    type: "model.received",
    attempt: loading.state.modelAttempt,
    tenantId: "tenant-a",
    config: managed,
  })
}

describe("enterprise account machine", () => {
  test("walks one login from the browser to a verified tenant", () => {
    const state = replay([
      { type: "login.requested" },
      { type: "authorization.received", attempt: 1, token: "token-1" },
      { type: "account.received", attempt: 1, account: member, tenants: [tenantA] },
    ])

    expect(state).toEqual({
      status: "signed-in",
      attempt: 2,
      token: "token-1",
      account: member,
      tenants: [tenantA],
      tenantId: "tenant-a",
      permission: { status: "loading", tenantId: "tenant-a" },
      model: { status: "idle" },
      modelAttempt: 0,
    })

    const verified = transition(state, {
      type: "permissions.received",
      attempt: 2,
      tenantId: "tenant-a",
      permissions: [],
      authorizationMode: "all",
    })

    expect(verified.state).toMatchObject({
      status: "signed-in",
      permission: { status: "verified", tenantId: "tenant-a", permissions: [], authorizationMode: "all" },
    })
    expect(snapshot(verified.state)).toMatchObject({
      phase: "signed-in",
      tenantId: "tenant-a",
      permission: { status: "verified", permissions: [], authorizationMode: "all" },
      failure: null,
    })
  })

  test("publishes no identity and no token while the browser flow runs", () => {
    const authorizing = replay([{ type: "login.requested" }])

    expect(snapshot(authorizing)).toMatchObject({ phase: "authorizing", account: null })
    expect(JSON.stringify(snapshot(authorizing))).not.toContain("token")
  })

  test("waits for an explicit choice when several tenants are effective", () => {
    const { state, attempt } = signedIn([tenantA, tenantB])

    expect(state).toMatchObject({
      status: "signed-in",
      tenantId: null,
      permission: { status: "unavailable", reason: "no-selection" },
    })
    expect(commands(state, { type: "tenant.selected", tenantId: "tenant-b" })).toEqual([
      { type: "read-permissions", attempt: attempt + 1, token: "token-1", tenantId: "tenant-b" },
    ])
  })

  test("keeps a single tenant that returned an empty permission list", () => {
    const { state, attempt } = signedIn()

    const verified = transition(state, {
      type: "permissions.received",
      attempt,
      tenantId: "tenant-a",
      permissions: [],
      authorizationMode: "all",
    }).state

    expect(snapshot(verified)).toMatchObject({
      phase: "signed-in",
      account: member,
      permission: { status: "verified", permissions: [], authorizationMode: "all" },
    })
  })

  test("shows a restricted account without querying a tenant", () => {
    const restricted = { ...member, mustChangePassword: true }

    const state = replay([
      { type: "login.requested" },
      { type: "authorization.received", attempt: 1, token: "token-1" },
      { type: "account.received", attempt: 1, account: restricted, tenants: [] },
    ])

    expect(state).toMatchObject({
      status: "signed-in",
      tenantId: null,
      permission: { status: "unavailable", reason: "password-change" },
    })
    expect(snapshot(state)).toMatchObject({ phase: "signed-in", account: { mustChangePassword: true } })
  })

  test("drops a result for an attempt the machine left", () => {
    const authorizing = replay([{ type: "login.requested" }])
    const cancelled = transition(authorizing, { type: "login.cancelled" }).state

    expect(
      transition(cancelled, { type: "authorization.received", attempt: 1, token: "late" }).state,
    ).toBe(cancelled)
    expect(transition(cancelled, { type: "account.failed", attempt: 1, failure: { code: "unverified" } }).state).toBe(
      cancelled,
    )
  })

  test("revokes the token of a cancelled verification attempt", () => {
    const verifying = replay([
      { type: "login.requested" },
      { type: "authorization.received", attempt: 1, token: "token-1" },
    ])

    expect(
      transition(verifying, { type: "login.cancelled" }),
    ).toEqual({
      state: { status: "signed-out", attempt: 2 },
      commands: [{ type: "cancel-authorization", attempt: 1, token: "token-1" }],
    })
  })

  test("revokes the token when the account read fails after the exchange", () => {
    const verifying = replay([
      { type: "login.requested" },
      { type: "authorization.received", attempt: 1, token: "token-1" },
    ])

    expect(
      transition(verifying, { type: "account.failed", attempt: 1, failure: { code: "unverified" } }),
    ).toEqual({
      state: { status: "signed-out", attempt: 2, failure: { code: "unverified" } },
      commands: [{ type: "revoke", attempt: 1, token: "token-1" }],
    })
  })

  test("skips a tenant removed before revalidation queries it", () => {
    const { state } = signedIn([tenantA])
    const revalidating = transition(state, { type: "revalidate.requested" }).state

    const refresh = transition(revalidating, {
      type: "account.refreshed",
      attempt: revalidating.attempt,
      account: member,
      tenants: [tenantB],
    })

    expect(refresh.state).toMatchObject({
      status: "signed-in",
      tenantId: null,
      permission: { status: "unavailable", reason: "no-selection" },
    })
    expect(refresh.commands).toEqual([])
  })

  test("verifies the kept tenant again after revalidation", () => {
    const { state } = signedIn([tenantA])
    const revalidating = transition(state, { type: "revalidate.requested" })

    const refreshed = transition(revalidating.state, {
      type: "account.refreshed",
      attempt: revalidating.state.attempt,
      account: member,
      tenants: [tenantA, tenantB],
    })

    expect(revalidating.commands).toEqual([
      { type: "read-account", attempt: revalidating.state.attempt, token: "token-1" },
    ])
    expect(refreshed.commands).toEqual([
      {
        type: "read-permissions",
        attempt: refreshed.state.attempt,
        token: "token-1",
        tenantId: "tenant-a",
      },
    ])
    expect(refreshed.state.attempt).toBeGreaterThan(revalidating.state.attempt)
  })

  test("refreshes the account list when the membership is revoked", () => {
    const { state, attempt } = signedIn([tenantA])

    const failed = transition(state, {
      type: "permissions.failed",
      attempt,
      tenantId: "tenant-a",
      failure: { code: "membership-revoked" },
    })

    expect(failed.state).toMatchObject({
      status: "signed-in",
      permission: { status: "failed", tenantId: "tenant-a", failure: { code: "membership-revoked" } },
    })
    expect(failed.commands).toEqual([{ type: "read-account", attempt: attempt + 1, token: "token-1" }])

    const refreshed = transition(failed.state, {
      type: "account.refreshed",
      attempt: attempt + 1,
      account: member,
      tenants: [tenantB],
    })

    expect(refreshed.state).toMatchObject({ tenantId: null, permission: { status: "unavailable" } })
    expect(refreshed.commands).toEqual([])
  })

  test("ends the session on a revoked native session", () => {
    const { state, attempt } = signedIn()

    const expired = transition(state, {
      type: "permissions.failed",
      attempt,
      tenantId: "tenant-a",
      failure: { code: "session-expired" },
    })

    expect(snapshot(expired.state)).toMatchObject({
      phase: "signed-out",
      failure: { code: "session-expired" },
      account: null,
    })
  })

  test("marks only the unconfirmed logout", () => {
    const { state, attempt } = signedIn()
    const signedOut = transition(state, { type: "logout.requested" })
    const loggedOut = attempt + 1

    expect(signedOut.state).toEqual({ status: "signed-out", attempt: loggedOut })
    expect(signedOut.commands).toEqual([{ type: "revoke", attempt: loggedOut, token: "token-1" }])
    expect(
      snapshot(transition(signedOut.state, { type: "logout.settled", attempt: loggedOut, confirmed: false }).state),
    ).toMatchObject({ remoteLogoutUnconfirmed: true })
    expect(
      snapshot(transition(signedOut.state, { type: "logout.settled", attempt: loggedOut, confirmed: true }).state),
    ).toMatchObject({ remoteLogoutUnconfirmed: false })
  })

  test("reads one snapshot per identity and joins duplicate triggers", () => {
    const loading = modelLoading()

    expect(loading.state).toMatchObject({
      status: "signed-in",
      model: { status: "loading", tenantId: "tenant-a", refresh: false },
    })
    expect(loading.commands).toEqual([
      { type: "read-model", attempt: loading.state.modelAttempt, token: "token-1", tenantId: "tenant-a" },
    ])

    expect(transition(loading.state, { type: "model.sync-requested" }).state).toBe(loading.state)
    expect(transition(loading.state, { type: "model.refresh-requested" }).state).toBe(loading.state)
  })

  test("applies the snapshot and broadcasts no key", () => {
    const ready = modelReady()

    expect(ready.commands).toEqual([{ type: "apply-model", config: managed }])
    expect(ready.state).toMatchObject({ model: { status: "ready", tenantId: "tenant-a", config: managed } })
    expect(snapshot(ready.state).model).toEqual({
      status: "ready",
      tenantId: "tenant-a",
      providerId: "deepseek",
      providerName: "DeepSeek",
      modelId: "deepseek-chat",
      modelName: "DeepSeek Chat",
      protocol: "deepseek",
    })
    expect(JSON.stringify(snapshot(ready.state))).not.toContain(managed.api_key)
  })

  test("keeps the last snapshot through a refresh network failure", () => {
    const ready = modelReady()
    const refreshing = transition(ready.state, { type: "model.refresh-requested" })

    expect(refreshing.state).toMatchObject({
      model: { status: "loading", tenantId: "tenant-a", refresh: true, previous: managed },
    })

    const failed = transition(refreshing.state, {
      type: "model.failed",
      attempt: refreshing.state.modelAttempt,
      tenantId: "tenant-a",
      failure: { code: "model-network" },
    })

    expect(failed.commands).toEqual([])
    expect(failed.state).toMatchObject({ model: { status: "failed", previous: managed } })
    expect(snapshot(failed.state).model).toMatchObject({
      status: "failed",
      providerName: "DeepSeek",
      modelName: "DeepSeek Chat",
    })

    const retried = transition(failed.state, { type: "model.refresh-requested" })

    expect(retried.commands).toEqual([
      { type: "read-model", attempt: retried.state.modelAttempt, token: "token-1", tenantId: "tenant-a" },
    ])
  })

  test("releases a snapshot the server refuses", () => {
    const ready = modelReady()
    const refreshing = transition(ready.state, { type: "model.refresh-requested" })

    const failed = transition(refreshing.state, {
      type: "model.failed",
      attempt: refreshing.state.modelAttempt,
      tenantId: "tenant-a",
      failure: { code: "model-forbidden" },
    })

    expect(failed.commands).toEqual([{ type: "clear-model" }])
    expect(failed.state).toMatchObject({ model: { status: "failed", previous: undefined } })
    expect(snapshot(failed.state).model).toMatchObject({ status: "failed", failure: { code: "model-forbidden" } })
  })

  test("drops a model answer for another attempt, tenant or user", () => {
    const loading = modelLoading()

    expect(
      transition(loading.state, {
        type: "model.received",
        attempt: loading.state.modelAttempt - 1,
        tenantId: "tenant-a",
        config: managed,
      }).state,
    ).toBe(loading.state)

    expect(
      transition(loading.state, {
        type: "model.received",
        attempt: loading.state.modelAttempt,
        tenantId: "tenant-b",
        config: { ...managed, tenant_id: "tenant-b" },
      }).state,
    ).toBe(loading.state)

    const foreign = transition(loading.state, {
      type: "model.received",
      attempt: loading.state.modelAttempt,
      tenantId: "tenant-a",
      config: { ...managed, user_id: "user-2" },
    })

    expect(foreign.state).toMatchObject({ model: { status: "failed", failure: { code: "model-invalid" } } })
    expect(foreign.commands).toEqual([{ type: "clear-model" }])
  })

  test("cancels an in-flight read when the tenant changes and releases the snapshot", () => {
    const { state } = signedIn([tenantA, tenantB])
    const selected = transition(state, { type: "tenant.selected", tenantId: "tenant-a" })

    const verified = transition(selected.state, {
      type: "permissions.received",
      attempt: selected.state.attempt,
      tenantId: "tenant-a",
      permissions: [],
      authorizationMode: "all",
    })

    const loading = transition(verified.state, { type: "model.sync-requested" })

    const ready = transition(loading.state, {
      type: "model.received",
      attempt: loading.state.modelAttempt,
      tenantId: "tenant-a",
      config: managed,
    })

    const switched = transition(ready.state, { type: "tenant.selected", tenantId: "tenant-b" })

    expect(switched.state).toMatchObject({ model: { status: "idle" } })
    expect(switched.commands).toEqual([
      { type: "clear-model" },
      { type: "read-permissions", attempt: switched.state.attempt, token: "token-1", tenantId: "tenant-b" },
    ])
  })

  test("reads the default again once revalidation verifies the tenant", () => {
    const ready = modelReady()

    const revalidating = transition(ready.state, { type: "revalidate.requested" })

    const refreshed = transition(revalidating.state, {
      type: "account.refreshed",
      attempt: revalidating.state.attempt,
      account: member,
      tenants: [tenantA],
    })

    const verifiedAgain = transition(refreshed.state, {
      type: "permissions.received",
      attempt: refreshed.state.attempt,
      tenantId: "tenant-a",
      permissions: [],
      authorizationMode: "all",
    })

    const syncing = transition(verifiedAgain.state, { type: "model.sync-requested" })

    expect(syncing.state).toMatchObject({
      model: { status: "loading", tenantId: "tenant-a", refresh: false, previous: managed },
    })
    expect(syncing.commands).toEqual([
      { type: "read-model", attempt: syncing.state.modelAttempt, token: "token-1", tenantId: "tenant-a" },
    ])
  })

  test("cancels a read on revalidation but keeps the applied snapshot usable", () => {
    const ready = modelReady()
    const refreshing = transition(ready.state, { type: "model.refresh-requested" })
    const revalidating = transition(refreshing.state, { type: "revalidate.requested" })

    expect(revalidating.commands).toEqual([
      { type: "cancel-model" },
      { type: "read-account", attempt: revalidating.state.attempt, token: "token-1" },
    ])
    expect(revalidating.state).toMatchObject({ model: { status: "ready", config: managed } })
    expect(
      transition(revalidating.state, {
        type: "model.failed",
        attempt: revalidating.state.modelAttempt,
        tenantId: "tenant-a",
        failure: { code: "model-network" },
      }).state,
    ).toBe(revalidating.state)
  })

  test("releases the snapshot on logout and on a permission refusal", () => {
    const ready = modelReady()
    const signedOut = transition(ready.state, { type: "logout.requested" })

    expect(signedOut.commands[0]).toEqual({ type: "clear-model" })

    const { state, attempt } = signedIn()

    const released = transition(
      {
        ...state,
        model: { status: "ready", tenantId: "tenant-a", config: managed },
      },
      {
        type: "permissions.failed",
        attempt,
        tenantId: "tenant-a",
        failure: { code: "membership-revoked" },
      },
    )

    expect(released.state).toMatchObject({ model: { status: "idle" } })
    expect(released.commands).toContainEqual({ type: "clear-model" })
    expect(released.commands).toContainEqual({ type: "read-account", attempt: attempt + 1, token: "token-1" })
  })

  test("releases the snapshot when revalidation returns another identity", () => {
    const ready = modelReady()
    const revalidating = transition(ready.state, { type: "revalidate.requested" })
    const other = { ...member, userId: "user-2" }

    const refreshed = transition(revalidating.state, {
      type: "account.refreshed",
      attempt: revalidating.state.attempt,
      account: other,
      tenants: [tenantA],
    })

    expect(refreshed.state).toMatchObject({ account: other, model: { status: "idle" } })
    expect(refreshed.commands[0]).toEqual({ type: "clear-model" })
  })
})
