import { expect, test } from "bun:test"
import { transition, view, type State } from "./sync-machine"
import { chatSyncEnabled } from "./mode"

const target = { origin: "https://sync.test", user_id: "alice", tenant_id: "tenant", token: "synthetic-private-token" }

test("stale success and expired results cannot change another identity or expose credentials", () => {
  const connected = transition({ status: "stopped", attempt: 0 }, { type: "connect", target })
  const running = transition(connected, { type: "poll", now: 100 })
  const switched = transition(running, { type: "connect", target: { ...target, user_id: "bob" } })
  expect(
    transition(switched, {
      type: "done",
      attempt: running.attempt,
      now: 200,
      pending: 0,
      opened: ["private/path"],
      lastSuccess: 200,
    }),
  ).toBe(switched)
  expect(
    transition(switched, {
      type: "failed",
      attempt: running.attempt,
      now: 200,
      pending: 2,
      opened: [],
      failure: "expired",
    }),
  ).toBe(switched)
  expect(JSON.stringify(view(switched))).not.toContain("token")
  expect(JSON.stringify(view(switched))).not.toContain("bob")
  const stopped = transition(running, { type: "stop" })
  expect(transition(stopped, { type: "poll", now: 10000 })).toBe(stopped)
})

test("retries honor rate limits and stop on permanent errors while preserving pending work", () => {
  let state: State = transition({ status: "stopped", attempt: 0 }, { type: "connect", target })
  state = transition(state, { type: "poll", now: 0 })
  expect(transition(state, { type: "poll", now: 1 })).toBe(state)
  state = transition(state, {
    type: "failed",
    attempt: state.attempt,
    now: 100,
    pending: 3,
    opened: ["db"],
    failure: "limited",
    retryAfter: 90000,
  })
  expect(transition(state, { type: "poll", now: 90099 })).toBe(state)
  state = transition(state, { type: "poll", now: 90100 })
  expect(state.status).toBe("syncing")
  state = transition(state, {
    type: "failed",
    attempt: state.attempt,
    now: 90101,
    pending: 3,
    opened: ["db"],
    failure: "oversize",
  })
  expect(transition(state, { type: "poll", now: 9999999 })).toBe(state)
  expect(view(state)).toMatchObject({ status: "failed", pending: 3, failure: "oversize" })
})

test("chat sync follows standard build defaults and explicit restart configuration", () => {
  for (const [channel, flags, expected] of [
    ["local", "", true],
    ["dev", "", true],
    ["release", "", false],
    ["release", "rsm_chat_sync", true],
    ["release", "all", true],
    ["dev", "all,-rsm_chat_sync", false],
  ] as const)
    expect(chatSyncEnabled({ OPENCODE_FLAGS: flags }, channel)).toBe(expected)
})
