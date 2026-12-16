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

test("a login grant is limited to its active revision, supported local tools and explicitly usable skill digests", () => {
  const skill = {
    resource_id: "local:demo",
    digest: "sha256:demo",
    name: "demo",
    description: "",
    required: true,
    entrypoint: "SKILL.md",
    platform: "posix",
    resources: [],
    dependencies: [],
    missing_dependencies: [],
  }

  const manifest = {
    protocol_version: 1,
    instance_id: "one",
    tenant_id: "tenant",
    agent_id: "agent",
    manifest_revision: "rev",
    name: "Demo",
    description: "",
    instructions: "",
    model_preference: null,
    tools: [
      { tool_id: "read", execution: "local", compatibility: "supported", required: true },
      { tool_id: "other", execution: "server", compatibility: "supported", required: false },
      { tool_id: "blocked", execution: "local", compatibility: "unsupported", required: false },
    ],
    skills: [skill, { ...skill, resource_id: "private:disabled" }],
    requirements: { tools_enumerated: true, withheld_skills: [], invalid_skills: [] },
    compatibility: { executable: true, reason: "", unsupported: [] },
  } as const

  const grant = { status: "ready", manifest, usable: new Set([skill.resource_id]) } as const

  const state = AgentAccess.transition(
    { status: "loading", attempt: 1 },
    {
      type: "loaded",
      attempt: 1,
      grants: new Map([[manifest.agent_id, grant]]),
    },
  )

  const model = { kind: "model" } as const
  expect(AgentAccess.allows(state, manifest, model)).toBe(true)
  expect(AgentAccess.allows(state, { ...manifest, instance_id: "two" }, model)).toBe(false)
  expect(AgentAccess.allows(state, { ...manifest, tenant_id: "other" }, model)).toBe(false)
  expect(AgentAccess.allows(state, { ...manifest, manifest_revision: "old" }, model)).toBe(false)
  expect(AgentAccess.allows(state, manifest, { kind: "tool", tool_id: "read" })).toBe(true)
  expect(AgentAccess.allows(state, manifest, { kind: "tool", tool_id: "other" })).toBe(false)
  expect(AgentAccess.allows(state, manifest, { kind: "tool", tool_id: "blocked" })).toBe(false)
  const use = { kind: "skill", resource_id: skill.resource_id, digest: skill.digest } as const
  expect(AgentAccess.allows(state, manifest, use)).toBe(true)
  expect(AgentAccess.allows(state, manifest, { ...use, digest: "different" })).toBe(false)
  expect(AgentAccess.allows(state, manifest, { ...use, resource_id: "private:disabled" })).toBe(false)
  expect(AgentAccess.allows(AgentAccess.transition(state, { type: "reset" }), manifest, model)).toBe(false)
})
