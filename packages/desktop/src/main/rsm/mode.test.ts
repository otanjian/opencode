import { describe, expect, test } from "bun:test"
import { rsmDefaultOrigin } from "../../shared/ipc-rpc/rsm"
import { enterpriseEnabled, modelSyncEnabled, resolveEnterpriseClientID, resolveEnterpriseOrigin } from "./mode"

describe("enterprise mode", () => {
  test.each([
    { flags: undefined, bundledDefault: false, enabled: false },
    { flags: undefined, bundledDefault: true, enabled: true },
    { flags: "", bundledDefault: true, enabled: true },
    { flags: "all", bundledDefault: true, enabled: true },
    { flags: "todo", bundledDefault: true, enabled: true },
    { flags: "rsm_desktop", bundledDefault: false, enabled: true },
    { flags: "-rsm_desktop", bundledDefault: true, enabled: false },
    { flags: "all,-rsm_desktop", bundledDefault: true, enabled: false },
    { flags: "rsm_desktop,-rsm_desktop", bundledDefault: true, enabled: false },
    { flags: "-rsm_desktop,rsm_desktop", bundledDefault: true, enabled: false },
  ])("resolves the enterprise build default and runtime opt-out: %j", ({ flags, bundledDefault, enabled }) => {
    expect(enterpriseEnabled(flags, bundledDefault)).toBe(enabled)
  })

  test("is off unless the opt-in flag is named", () => {
    expect(enterpriseEnabled(undefined)).toBe(false)
    expect(enterpriseEnabled("")).toBe(false)
    expect(enterpriseEnabled("all")).toBe(false)
    expect(enterpriseEnabled("todo,codemode_repl")).toBe(false)
    expect(enterpriseEnabled("rsm_desktop")).toBe(true)
    expect(enterpriseEnabled("all,rsm_desktop")).toBe(true)
    expect(enterpriseEnabled(" rsm_desktop ")).toBe(true)
  })

  test("honours an explicit opt-out", () => {
    expect(enterpriseEnabled("rsm_desktop,-rsm_desktop")).toBe(false)
    expect(enterpriseEnabled("-rsm_desktop,rsm_desktop")).toBe(false)
    expect(enterpriseEnabled("-rsm_desktop")).toBe(false)
    expect(enterpriseEnabled("rsm-something")).toBe(false)
  })

  test("syncs the default model in local and dev builds unless a release or opt-out says otherwise", () => {
    expect(modelSyncEnabled({}, "local")).toBe(true)
    expect(modelSyncEnabled({}, "dev")).toBe(true)
    expect(modelSyncEnabled({}, "release")).toBe(false)
    expect(modelSyncEnabled({ OPENCODE_CHANNEL: "dev" }, undefined)).toBe(true)
    expect(modelSyncEnabled({ OPENCODE_CHANNEL: "release" }, undefined)).toBe(false)
  })

  test("lets OPENCODE_FLAGS enable or disable the model sync on any build", () => {
    expect(modelSyncEnabled({ OPENCODE_FLAGS: "rsm_model_sync" }, "release")).toBe(true)
    expect(modelSyncEnabled({ OPENCODE_FLAGS: "all" }, "release")).toBe(true)
    expect(modelSyncEnabled({ OPENCODE_FLAGS: "all,-rsm_model_sync" }, "dev")).toBe(false)
    expect(modelSyncEnabled({ OPENCODE_FLAGS: "-rsm_model_sync" }, "local")).toBe(false)
    expect(modelSyncEnabled({ OPENCODE_FLAGS: "rsm_desktop" }, "release")).toBe(false)
  })

  test("syncs the managed model by default in an enterprise build", () => {
    expect(modelSyncEnabled({}, "release", true)).toBe(true)
    expect(modelSyncEnabled({ OPENCODE_FLAGS: "-rsm_model_sync" }, "release", true)).toBe(false)
  })

  test("defaults to production and accepts a tenant test environment", () => {
    expect(resolveEnterpriseOrigin({})).toBe(rsmDefaultOrigin)
    expect(resolveEnterpriseOrigin({ OPENCODE_RSM_DESKTOP_ORIGIN: "" })).toBe(rsmDefaultOrigin)
    expect(resolveEnterpriseOrigin({ OPENCODE_RSM_DESKTOP_ORIGIN: "  " })).toBe(rsmDefaultOrigin)
    expect(resolveEnterpriseOrigin({ OPENCODE_RSM_DESKTOP_ORIGIN: "https://rd.rsmxm.example" })).toBe(
      "https://rd.rsmxm.example",
    )
    expect(resolveEnterpriseOrigin({ OPENCODE_RSM_DESKTOP_ORIGIN: "https://rd.rsmxm.example/" })).toBe(
      "https://rd.rsmxm.example",
    )
    expect(resolveEnterpriseOrigin({ OPENCODE_RSM_DESKTOP_ORIGIN: "http://127.0.0.1:8080" })).toBe(
      "http://127.0.0.1:8080",
    )
    expect(resolveEnterpriseOrigin({ OPENCODE_RSM_DESKTOP_ORIGIN: "http://localhost:8080" })).toBe(
      "http://localhost:8080",
    )
  })

  test("accepts a remote http origin exactly as written", () => {
    // The reference client keeps a user's own remote address as entered; upgrading it would point elsewhere.
    expect(resolveEnterpriseOrigin({ OPENCODE_RSM_DESKTOP_ORIGIN: "http://183.251.94.94:9900" })).toBe(
      "http://183.251.94.94:9900",
    )
  })

  test("refuses an origin that could leak the session", () => {
    expect(resolveEnterpriseOrigin({ OPENCODE_RSM_DESKTOP_ORIGIN: "https://user:pass@rd.rsmxm.example" })).toBe(
      rsmDefaultOrigin,
    )
    expect(resolveEnterpriseOrigin({ OPENCODE_RSM_DESKTOP_ORIGIN: "https://rd.rsmxm.example/?tenant=1" })).toBe(
      rsmDefaultOrigin,
    )
    expect(resolveEnterpriseOrigin({ OPENCODE_RSM_DESKTOP_ORIGIN: "https://rd.rsmxm.example/tenant" })).toBe(
      rsmDefaultOrigin,
    )
    expect(resolveEnterpriseOrigin({ OPENCODE_RSM_DESKTOP_ORIGIN: "ftp://rd.rsmxm.example" })).toBe(rsmDefaultOrigin)
    expect(resolveEnterpriseOrigin({ OPENCODE_RSM_DESKTOP_ORIGIN: "not a url" })).toBe(rsmDefaultOrigin)
  })

  test("presents its own client id unless a deployment names another one", () => {
    expect(resolveEnterpriseClientID({})).toBe("rsmdesktop")
    expect(resolveEnterpriseClientID({ OPENCODE_RSM_DESKTOP_CLIENT_ID: "  " })).toBe("rsmdesktop")
    expect(resolveEnterpriseClientID({ OPENCODE_RSM_DESKTOP_CLIENT_ID: "cowagent-desktop" })).toBe("cowagent-desktop")
    expect(resolveEnterpriseClientID({ OPENCODE_RSM_DESKTOP_CLIENT_ID: "bad id/../" })).toBe("rsmdesktop")
  })
})
