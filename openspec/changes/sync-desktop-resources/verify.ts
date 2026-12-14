// Run through verify.py. The parent supplies a one-time fixture key, loopback server and temporary HOME.
import assert from "node:assert/strict"
import path from "node:path"
import { OpenCode } from "@opencode/client"
import { createRsmBroker } from "../../../packages/desktop/src/main/rsm/broker"
import { createDesktopRuntime } from "../../../packages/desktop/src/main/rsm/runtime"
import { createAgentInstallations } from "../../../packages/desktop/src/main/rsm/installations"
import { createSyncSources } from "../../../packages/desktop/src/main/rsm/sync-sources"
import { openDatabase } from "../../../packages/desktop/src/main/storage/database"

const home = process.env.HOME
const origin = process.env.OPENCODE_RSM_DESKTOP_ORIGIN
const secret = process.env.RSM_FIXTURE_NONCE
delete process.env.RSM_FIXTURE_NONCE
assert(home && path.basename(home).startsWith("rdai-resource-check-"))
assert(origin && new URL(origin).hostname === "127.0.0.1")
assert(secret)

const fixture = async (action: "snapshot" | "update" | "revoke" | "deny") => {
  const response = await fetch(origin + "/fixture/" + action, { headers: { "X-Fixture": secret } })
  assert.equal(response.status, 200)
  const body: { downloads: number } = await response.json()
  return body.downloads
}

const root = path.join(home, "enterprise")
const db = openDatabase(path.join(home, "desktop.sqlite"))
const installations = createAgentInstallations(db.db)
const keys = new Map<string, string>()
const runtime = createDesktopRuntime({
  root,
  home,
  command: async () => [
    process.execPath,
    "--preload",
    Bun.resolveSync("@opentui/solid/preload", path.resolve("../cli")),
    path.resolve("../cli/src/index.ts"),
  ],
  credential: (url, password) => (password ? keys.set(url, password) : keys.delete(url)),
  changed: () => {},
  sync: { enabled: false, sources: createSyncSources(db.db), installations },
})
const callers = new Map<string, Parameters<typeof runtime.activate>[5]>()
const broker = createRsmBroker({
  resourceRoot: root,
  installations,
  runtime: async (...args) => {
    // Exercise the exact native callback given to each CLI worker. No external model is needed.
    if (args[0].action === "launch") callers.set(args[0].id, args[5])
    return runtime.activate(...args)
  },
  endpoints: runtime.endpoints,
  invalidate: runtime.invalidate,
  openExternal: async (url) => {
    assert.equal(new URL(url).origin, origin)
    const response = await fetch(url, { redirect: "manual", headers: { "X-Fixture": secret } })
    const callback = response.headers.get("Location")
    assert(callback && new URL(callback).hostname === "127.0.0.1")
    void fetch(callback).catch(() => {})
  },
  onChange: () => {},
})

const files = (pattern: string) => Array.fromAsync(new Bun.Glob(pattern).scan({ cwd: root, dot: true, absolute: true }))

try {
  broker.login()
  const deadline = Date.now() + 15_000
  while (!broker.status().launchPermissions) {
    if (Date.now() > deadline) throw new Error("Fixture login timeout in " + broker.status().phase)
    await Bun.sleep(20)
  }
  const status = broker.status()
  assert(status.account && status.tenantId)
  assert.equal(status.installed?.length, 0)
  const scope = { origin, tenantId: status.tenantId, userId: status.account.userId }
  const catalog = await broker.agentCatalog()
  assert.equal(catalog.status, "ready")
  assert.deepEqual(
    catalog.skills.items.map((s) => [s.id, s.state]),
    [
      ["local:catalog-only", "catalog-only"],
      ["local:invoice", "synced"],
    ],
  )
  assert.deepEqual(
    catalog.tools.items.map((t) => t.id),
    ["builtin:read"],
  )
  const [publicFile] = await files("*/.rdai/skills/*/scripts/check.txt")
  assert.equal(await Bun.file(publicFile).text(), "first version")
  const [toolIndex] = await files("*/.rdai/tools/catalog.json")
  assert.deepEqual(await Bun.file(toolIndex).json(), catalog.tools.items)

  const initial = new Map<string, string>()
  for (const id of ["audit", "finance"]) {
    const receipt = await broker.agentAction({ ...scope, id, action: "install" })
    assert.equal(receipt.status, "ready")
    const manifest = installations.get(scope, id)?.manifest
    assert(manifest)
    assert.deepEqual(manifest.desktop_plugins, ["preview-" + id])
    assert.deepEqual(
      manifest.skills.map((s) => [s.resource_id, s.authorization_source]),
      [
        ["local:invoice", "shared"],
        ["private:review", "private"],
      ],
    )
    initial.set(id, receipt.server)
  }
  assert.equal((await files("*/*/packages/*/SKILL.md")).length, 2)
  assert.equal((await files("*/.rdai/skills/*/SKILL.md")).length, 1)
  assert.equal(await fixture("snapshot"), 1)

  const live = async (id: string) => {
    const launched = await broker.agentAction({ ...scope, id, action: "launch" })
    assert.equal(launched.status, "ready")
    assert.equal(launched.server, initial.get(id))
    const endpoint = runtime.endpoints().find((s) => s.agentId === id)
    assert(endpoint)
    const password = keys.get(endpoint.url)
    assert(password)
    const client = OpenCode.make({
      baseUrl: endpoint.url,
      headers: { Authorization: "Basic " + Buffer.from("opencode:" + password).toString("base64") },
    })
    const location = { directory: endpoint.directory }
    let ext = (await client.experimental.desktop.extensions({ location })).data
    // A newly started Location can legitimately answer before every plugin has registered.
    const deadline = Date.now() + 10_000
    while (!ext.tools.some((t) => t.id === "read") && Date.now() < deadline) {
      await Bun.sleep(50)
      ext = (await client.experimental.desktop.extensions({ location })).data
    }
    assert(ext.binding)
    assert.deepEqual(ext.binding.plugins, ["preview-" + id])
    assert.deepEqual(
      ext.binding.mcp.map((s) => s.name),
      id === "audit" ? ["Audit Reports"] : [],
    )
    assert.equal(ext.tools.filter((t) => t.source === "server").length, id === "audit" ? 1 : 0)
    assert(ext.tools.some((t) => t.id === "read" && t.source === "local"))
    const skills = (await client.skill.list({ location })).data
    assert.equal(skills.length, ext.binding.skills.length)
    const review = skills.find((s) => s.name === "review")
    assert(review)
    assert((await Bun.file(review.path).text()).includes(id + " only"))
    return { ext, endpoint, client, location, skills }
  }

  const audit = await live("audit")
  await live("finance")
  const tool = audit.ext.tools.find((t) => t.source === "server")
  const allowed = callers.get("audit")
  const denied = callers.get("finance")
  assert(tool && allowed && denied)
  const call = { tool_id: tool.id, arguments: { tool: "payload" }, call_id: "audit-one" }
  const result = await allowed(call)
  assert(result.ok)
  assert.deepEqual(result.result.content, [{ type: "text", text: "Audit sample" }])
  assert.equal((await denied({ ...call, call_id: "finance-rejected" })).ok, false)

  const session = await audit.client.session.create({ location: audit.location, title: "Keep this history" })
  await fixture("update")
  await broker.agentCatalog()
  const next = await live("audit")
  assert.equal(next.endpoint.directory, audit.endpoint.directory)
  const invoice = next.skills.find((s) => s.name === "invoice")
  assert(invoice)
  assert.equal(await Bun.file(path.join(path.dirname(invoice.path), "scripts/check.txt")).text(), "second version")
  assert.equal((await next.client.session.get({ sessionID: session.id })).title, "Keep this history")
  assert.equal(await fixture("snapshot"), 2)

  await fixture("revoke")
  const revoked = await broker.agentCatalog()
  assert.equal(revoked.status, "ready")
  assert.equal(revoked.skills.items.length, 0)
  assert.equal(revoked.tools.items.length, 0)
  assert.deepEqual(await Bun.file(toolIndex).json(), [])
  const after = await live("audit")
  assert.deepEqual(
    after.ext.binding?.skills.map((s) => s.id),
    ["private:review"],
  )
  await live("finance")
  assert.equal(runtime.endpoints().length, 2)
  await fixture("deny")
  await broker.agentCatalog()
  assert.equal(runtime.endpoints().length, 0)
  const launch = await broker.agentAction({ ...scope, id: "audit", action: "launch" })
  assert(["missing", "forbidden"].includes(launch.status), launch.status)
  console.log("PASS. Login, catalogs, agent isolation, version update, history and revocation.")
} finally {
  broker.dispose()
  runtime.dispose()
  db.close()
}
