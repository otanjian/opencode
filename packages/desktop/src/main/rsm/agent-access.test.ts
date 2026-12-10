import { expect, test } from "bun:test"
import { AgentAccess } from "./agent-access"

test("only the current login or tenant attempt can publish launch permissions", () => {
  const grants = new Map<string, AgentAccess.Grant>([["one", { status: "forbidden" }]])
  const loading = AgentAccess.transition({ status: "idle" }, { type: "load", attempt: 1 })
  expect(AgentAccess.snapshot(loading)).toBeUndefined()
  expect(AgentAccess.grant(loading, "one")).toBeUndefined()
  const reset = AgentAccess.transition(loading, { type: "reset" })
  expect(AgentAccess.transition(reset, { type: "loaded", attempt: 1, grants })).toBe(reset)
  const next = AgentAccess.transition(reset, { type: "load", attempt: 2 })
  expect(AgentAccess.transition(next, { type: "loaded", attempt: 1, grants })).toBe(next)
  const ready = AgentAccess.transition(next, { type: "loaded", attempt: 2, grants })
  expect(AgentAccess.snapshot(ready)).toEqual([{ id: "one", status: "forbidden" }])
  expect(AgentAccess.grant(ready, "one")).toEqual({ status: "forbidden" })
  expect(AgentAccess.transition(ready, { type: "loaded", attempt: 2, grants: new Map() })).toBe(ready)
  expect(
    AgentAccess.transition(ready, { type: "installed", attempt: 1, id: "two", grant: { status: "missing" } }),
  ).toBe(ready)

  const installed = AgentAccess.transition(ready, {
    type: "installed",
    attempt: 2,
    id: "two",
    grant: { status: "incompatible" },
  })

  expect(AgentAccess.snapshot(installed)).toEqual([
    { id: "one", status: "forbidden" },
    { id: "two", status: "incompatible" },
  ])
  expect(AgentAccess.snapshot(AgentAccess.transition(installed, { type: "reset" }))).toBeUndefined()
})
