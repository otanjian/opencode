import { expect, test } from "bun:test"
import type { RsmStatus } from "@/runtime/platform/rsm"
import { installedAgentDraft } from "./draft"

test("a draft uses the current local permission and endpoint without relaunching the agent", async () => {
  const binding = { origin: "https://example.test", userId: "one", tenantId: "team", id: "one", localId: "rsm-one" }

  const status: RsmStatus = {
    enabled: true,
    phase: "signed-in",
    origin: binding.origin,
    account: {
      userId: binding.userId,
      username: "member",
      displayName: "Member",
      isPlatformAdmin: false,
      mustChangePassword: false,
    },
    tenantId: binding.tenantId,
    tenants: [{ id: "team", name: "Team", code: "team" }],
    permission: { status: "verified", tenantId: binding.tenantId, permissions: [], authorizationMode: null },
    modelSync: false,
    model: { status: "idle" },
    runtimes: [{ key: "rsm:one", url: "http://127.0.0.1", name: "One", directory: "/work", agentId: "one" }],
    failure: null,
    remoteLogoutUnconfirmed: false,
  }

  const platform = { status: async () => status }
  expect(await installedAgentDraft(platform, binding, "rsm:one")).toBeUndefined()
  status.launchPermissions = [{ id: "one", status: "forbidden" }]
  expect(await installedAgentDraft(platform, binding, "rsm:one")).toBeUndefined()
  status.launchPermissions = [{ id: "one", status: "ready" }]
  expect((await installedAgentDraft(platform, binding, "rsm:one"))?.directory).toBe("/work")
  expect(await installedAgentDraft(platform, binding, "rsm:other")).toBeUndefined()
  expect(await installedAgentDraft(platform, { ...binding, userId: "two" }, "rsm:one")).toBeUndefined()
  expect(await installedAgentDraft(platform, { ...binding, tenantId: "other" }, "rsm:one")).toBeUndefined()
})
