import { describe, expect, test } from "bun:test"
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

function replay(events: readonly Event[], from: State = initialState(true)) {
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

describe("enterprise account machine", () => {
  test("stays disabled without the opt-in flag", () => {
    const state = replay([{ type: "login.requested" }], initialState(false))

    expect(state).toEqual({ status: "disabled", attempt: 0 })
    expect(snapshot(state)).toMatchObject({ enabled: false, phase: "signed-out", account: null })
  })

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
})
