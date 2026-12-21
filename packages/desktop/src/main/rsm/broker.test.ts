import { afterEach, beforeEach, describe, expect, test } from "bun:test"
import { RsmModel } from "@opencode/schema/rsm-model"
import { createHash } from "node:crypto"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"
import { authorizationReturnUrl } from "../identity"
import { openDatabase } from "../storage/database"
import { createDesktopRuntime } from "./runtime"
import { createAgentInstallations } from "./installations"
import type { RuntimeManifest } from "./client"
import type { RsmIntent } from "@opencode/schema/rsm-runtime"
import type { RsmAgentRequest, RsmStatus } from "../../shared/ipc-rpc/rsm"
import { RsmStatusChanged } from "../../shared/ipc-rpc/events"
import { createRsmBroker, RsmBrokerError, type RsmBroker, type RsmBrokerOptions } from "./broker"

type TokenRequest = {
  readonly code: string
  readonly code_verifier: string
  readonly client_id: string
  readonly redirect_uri: string
}

type Call = { readonly path: string; readonly method: string; readonly headers: Headers; readonly body?: TokenRequest }

type Reply = Response | Promise<Response>

type Agent = {
  readonly origin: string
  readonly calls: Call[]
  readonly browserURLs: string[]
  readonly browserPages: string[]
  token: (body?: TokenRequest) => Reply
  me: () => Reply
  context: (tenantId: string) => Reply
  runtime: (path: string, body?: TokenRequest) => Reply
  model: () => Reply
  workbench: (tenantId: string) => Reply
  logout: () => Reply
  stop: () => void
}

function json<Body>(body: Body, status = 200) {
  return Response.json(body, { status })
}

function startAgent(): Agent {
  const calls: Call[] = []

  const agent: Agent = {
    origin: "",
    calls,
    browserURLs: [],
    browserPages: [],
    token: () => json({ status: "success", token: "token-1" }),
    me: () =>
      json({
        status: "success",
        user: { id: "user-1", username: "member", display_name: "Member" },
        tenants: [{ id: "tenant-a", code: "a", name: "Tenant A" }],
      }),
    context: () => json({ status: "success", effective_permissions: ["project.read"], authorization_mode: "roles" }),
    runtime: () => json({ status: "error", code: "feature_unavailable" }, 503),
    model: () => json({ status: "error", code: "not_found" }, 404),
    workbench: (tenantId) => json({ status: "success", tenant_id: tenantId, agents: [] }),
    logout: () => json({ status: "success" }),
    stop: () => server.stop(true),
  }

  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    async fetch(request) {
      const url = new URL(request.url)

      // SAFETY: this fake serves only the broker's documented exchange request, whose body the cases read by field.
      const body =
        request.method === "POST"
          ? ((await request.json().catch(() => undefined)) as TokenRequest | undefined)
          : undefined

      const call = { path: url.pathname, method: request.method, headers: request.headers, body }
      calls.push(call)

      if (url.pathname === "/auth/desktop/token") return agent.token(body)

      if (url.pathname === "/auth/me") return agent.me()

      if (url.pathname === "/auth/context") return agent.context(request.headers.get("x-tenant-id") ?? "")

      if (url.pathname === "/api/desktop/runtime/model-config") return agent.model()

      if (
        url.pathname.startsWith("/api/desktop/runtime/") ||
        url.pathname.startsWith("/api/experimental/desktop-resources/") ||
        url.pathname === "/api/skills" ||
        url.pathname === "/api/tools"
      )
        return agent.runtime(url.pathname, body)

      if (url.pathname === "/api/agents" && url.searchParams.get("view") === "workbench")
        return agent.workbench(request.headers.get("x-tenant-id") ?? "")

      if (url.pathname === "/api/agents/one/avatar")
        return new Response(Uint8Array.from([137, 80, 78, 71]), { headers: { "content-type": "image/png" } })

      if (url.pathname === "/auth/logout") return agent.logout()

      return json({ status: "error", code: "not_found" }, 404)
    },
  })

  agent.origin = `http://127.0.0.1:${server.port}`

  return agent
}

/** The browser after the authorization page: the server redirects it to the attempt's loopback listener. */
function redirectTo(agent: Agent, code = "code-1") {
  return (url: string) => {
    agent.browserURLs.push(url)
    const authorize = new URL(url)
    const callback = new URL(authorize.searchParams.get("redirect_uri") ?? "")
    callback.searchParams.set("code", code)
    callback.searchParams.set("state", authorize.searchParams.get("state") ?? "")

    return fetch(callback)
      .then((response) => response.text())
      .then((html) => agent.browserPages.push(html))
      .then(
        () => undefined,
        () => undefined,
      )
  }
}

async function waitFor<T>(read: () => T | undefined, timeout = 3_000): Promise<T> {
  const started = Date.now()

  for (;;) {
    const value = read()

    if (value !== undefined) return value

    if (Date.now() - started > timeout) throw new Error("timed out waiting for the account to settle")
    await Bun.sleep(5)
  }
}

function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((done) => (resolve = done))

  return { promise, resolve }
}

function callTo(agent: Agent, path: string) {
  return agent.calls.find((call) => call.path === path)
}

function callsTo(agent: Agent, path: string) {
  return agent.calls.filter((call) => call.path === path)
}

/** A broker over the fake agent, with every snapshot it publishes. */
function brokerOver(
  agent: Agent,
  browser: (url: string) => void = redirectTo(agent),
  authorizeTimeoutMs?: number,
  options: Partial<RsmBrokerOptions> = {},
) {
  const statuses: RsmStatus[] = []

  const broker: RsmBroker = createRsmBroker({
    openExternal: (url) => Promise.resolve().then(() => browser(url)),
    returnUrl: () => "rongdaai-dev://console/authorized?window=main",
    onChange: (status) => statuses.push(status),
    authorizeTimeoutMs,
    ...options,
  })

  return { broker, statuses }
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

function setEnterpriseMode(agent: Agent) {
  process.env.OPENCODE_FLAGS = "rsm_desktop"
  process.env.OPENCODE_RSM_DESKTOP_ORIGIN = agent.origin
}

const saved = {
  flags: process.env.OPENCODE_FLAGS,
  origin: process.env.OPENCODE_RSM_DESKTOP_ORIGIN,
}

let agent: Agent

beforeEach(() => {
  agent = startAgent()
  setEnterpriseMode(agent)
})

afterEach(() => {
  agent.stop()

  if (saved.flags === undefined) delete process.env.OPENCODE_FLAGS
  else process.env.OPENCODE_FLAGS = saved.flags

  if (saved.origin === undefined) delete process.env.OPENCODE_RSM_DESKTOP_ORIGIN
  else process.env.OPENCODE_RSM_DESKTOP_ORIGIN = saved.origin
})

describe("enterprise account broker", () => {
  test.each([
    { endpoint: "manifest", failures: 1, status: 409, expected: "ready", reads: 2 },
    { endpoint: "manifest", failures: 2, status: 409, expected: "changed", reads: 2 },
    { endpoint: "skills/package", failures: 1, status: 409, expected: "ready", reads: 2 },
    { endpoint: "skills/package", failures: 2, status: 409, expected: "changed", reads: 2 },
    { endpoint: "authorize", failures: 1, status: 409, expected: "ready", reads: 2 },
    { endpoint: "authorize", failures: 2, status: 409, expected: "changed", reads: 2 },
    { endpoint: "manifest", failures: 1, status: 403, expected: "forbidden", reads: 1 },
    { endpoint: "authorize", failures: 1, status: 403, expected: "ready", reads: 1 },
  ])("refreshes an install once after $endpoint changes ($failures failures, $status)", async (scenario) => {
    const dir = await mkdtemp(path.join(tmpdir(), "rsm-install-refresh-"))
    const database = openDatabase(path.join(dir, "drafts.sqlite"))
    const installations = createAgentInstallations(database.db)
    const scope = { origin: agent.origin, userId: "user-1", tenantId: "tenant-a" }
    const id = scenario.endpoint === "authorize" ? "sap-workbench-team" : "sap-assistant-team"
    const digest = (text: string) => "sha256:" + createHash("sha256").update(text).digest("hex")
    const file = { relative_path: "SKILL.md", size: 4, digest: digest("demo") }

    const skill = {
      resource_id: "local:sample",
      name: "sample",
      description: "Example",
      digest: digest(file.relative_path + "\0" + file.digest + "\0" + file.size + "\x01"),
      entrypoint: "SKILL.md",
      required: true,
      platform: process.platform === "win32" ? "win32" : "posix",
      resources: [file],
      dependencies: [],
      missing_dependencies: [],
    }

    const manifest: RuntimeManifest = {
      protocol_version: 1,
      instance_id: "instance",
      tenant_id: scope.tenantId,
      agent_id: id,
      manifest_revision: "rev-1",
      name: "Analyst",
      description: "",
      instructions: "Write a summary",
      model_preference: null,
      tools: [],
      skills: [skill],
      requirements: { tools_enumerated: true, withheld_skills: [], invalid_skills: [] },
      compatibility: { executable: true, reason: "", unsupported: [] },
    }

    let failures = 0
    agent.runtime = (url) => {
      if (url.endsWith("/bootstrap"))
        return json({ status: "success", data: { protocol_version: 1, instance_id: "instance" } })

      if (url.endsWith("/" + scenario.endpoint) && failures++ < scenario.failures)
        return json({ status: "error", code: "manifest_changed" }, scenario.status)

      if (url.endsWith("/skills/package"))
        return json({
          status: "success",
          data: {
            agent_id: id,
            manifest_revision: "rev-1",
            resource_id: skill.resource_id,
            digest: skill.digest,
            platform: skill.platform,
            resources: [file],
            entries: [{ ...file, body_base64: Buffer.from("demo").toString("base64") }],
          },
        })

      if (url.endsWith("/authorize"))
        return json({
          status: "success",
          data: {
            allowed: true,
            agent_id: id,
            manifest_revision: "rev-1",
            intent: { kind: "model" },
            skills: [{ resource_id: skill.resource_id, digest: skill.digest }],
            usable_skill_ids: [skill.resource_id],
          },
        })

      return json({ status: "success", data: manifest })
    }

    const native = createDesktopRuntime({
      root: dir,
      home: dir,
      command: async () => {
        throw new Error("Installing must not start a model service")
      },
      credential: () => {},
      changed: () => {},
    })

    const linked: string[] = []

    const { broker } = brokerOver(agent, redirectTo(agent), undefined, {
      installations,
      runtime: native.activate,
      sap: {
        connect: () => {},
        matches: (agentId) => agentId === id,
        request: async () => new Response(null, { status: 403 }),
        installFor: (agentId) => {
          expect(installations.get(scope, agentId)?.manifest).toBeDefined()
          linked.push(agentId)

          return Promise.reject(new Error("SAP unavailable"))
        },
      },
    })

    try {
      broker.login()
      await waitFor(() => broker.status().launchPermissions)
      expect((await broker.agentAction({ ...scope, id, action: "install" })).status).toBe(scenario.expected)
      expect(callsTo(agent, "/api/desktop/runtime/agents/" + id + "/manifest")).toHaveLength(scenario.reads)
      expect(Object.keys(installations.list(scope))).toEqual(scenario.expected === "ready" ? [id] : [])
      expect(linked).toEqual(scenario.expected === "ready" && scenario.status !== 403 ? [id] : [])
    } finally {
      broker.dispose()
      native.dispose()
      database.close()
      await rm(dir, { recursive: true, force: true })
    }
  })

  test("distinguishes an empty workbench from denied, malformed and stale team results", async () => {
    const { broker } = brokerOver(agent)
    expect(await broker.listWorkbench()).toEqual({ status: "expired" })
    broker.login()
    await waitFor(() => broker.status().permission?.status === "verified" || undefined)
    expect(await broker.listWorkbench()).toEqual({ status: "ready", agents: [], installed: [] })
    expect(callTo(agent, "/api/agents")?.headers.get("authorization")).toBe("Bearer token-1")
    expect(callTo(agent, "/api/agents")?.headers.get("x-tenant-id")).toBe("tenant-a")
    expect(await broker.agentAvatar("one")).toBe("data:image/png;base64,iVBORw==")
    expect(callTo(agent, "/api/agents/one/avatar")?.headers.get("x-tenant-id")).toBe("tenant-a")

    agent.workbench = () =>
      json({
        status: "success",
        tenant_id: "tenant-a",
        agents: [{ id: "one", name: "Restricted", description: "", avatar: null, tags: [], can_chat: false }],
      })
    expect(await broker.listWorkbench()).toEqual({
      status: "ready",
      agents: [{ id: "one", name: "Restricted", description: "", avatar: null, tags: [], canChat: false }],
      installed: [],
    })

    agent.workbench = () => json({ status: "success", tenant_id: "other-team", agents: [] })
    expect(await broker.listWorkbench()).toEqual({ status: "failed" })
    agent.workbench = () => json({ status: "success", agents: [{ id: "one" }] })
    expect(await broker.listWorkbench()).toEqual({ status: "failed" })
    agent.workbench = () => json({ status: "error" }, 403)
    expect(await broker.listWorkbench()).toEqual({ status: "forbidden" })

    const pending = deferred<Response>()
    const requested = deferred<boolean>()
    agent.workbench = () => {
      requested.resolve(true)

      return pending.promise
    }

    const result = broker.listWorkbench()
    await requested.promise
    broker.logout()
    pending.resolve(json({ status: "success", tenant_id: "tenant-a", agents: [] }))
    expect(await result).toEqual({ status: "failed" })
    broker.dispose()
  })

  test("installs without a model service and restores the verified local definition after restarting", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "rsm-install-"))
    const filename = path.join(dir, "drafts.sqlite")
    const scope = { origin: agent.origin, userId: "user-1", tenantId: "tenant-a" }
    const install: RsmAgentRequest = { ...scope, id: "one", action: "install" }
    const launch: RsmAgentRequest = { ...install, action: "launch" }

    const manifest = {
      protocol_version: 1,
      instance_id: "instance",
      tenant_id: scope.tenantId,
      agent_id: "one",
      manifest_revision: "rev-1",
      name: "Analyst",
      description: "",
      instructions: "Write a summary",
      model_preference: null,
      tools: [],
      skills: [],
      requirements: { tools_enumerated: true, withheld_skills: [], invalid_skills: [] },
      compatibility: { executable: true, reason: "", unsupported: [] },
    }

    agent.workbench = () =>
      json({
        status: "success",
        tenant_id: scope.tenantId,
        agents: [
          { id: "one", name: manifest.name, description: "", avatar: null, tags: [], can_chat: true },
          { id: "two", name: manifest.name, description: "", avatar: null, tags: [], can_chat: true },
        ],
      })
    const bootstrap = "/api/desktop/runtime/bootstrap"
    const calls: string[] = []
    const database = openDatabase(filename)
    const ready = { status: "ready", localId: "rsm-one", server: "rsm-local" } as const

    const native = createDesktopRuntime({
      root: dir,
      home: dir,
      command: async () => {
        throw new Error("Installing must not start a model service")
      },
      credential: () => {},
      changed: () => {},
    })

    const invalidated: string[] = []
    const checks: ((intent: RsmIntent) => Promise<boolean>)[] = []

    const runtime: NonNullable<RsmBrokerOptions["runtime"]> = async (
      input,
      resource,
      signal,
      authorize,
      getPackage,
      callTool,
    ) => {
      if (resource.manifest_revision === "rev-broken") return { status: "incompatible" }

      if (resource.agent_id === "two") return native.activate(input, resource, signal, authorize, getPackage, callTool)

      if (input.action === "install")
        expect((await native.activate(input, resource, signal, authorize, getPackage, callTool)).status).toBe("ready")

      if (input.action === "launch") checks.push(authorize)
      calls.push(input.action + ":" + resource.agent_id)

      return ready
    }

    const linked: string[] = []

    const open = async (db: typeof database.db, activate = runtime) => {
      const { broker } = brokerOver(agent, redirectTo(agent), undefined, {
        runtime: activate,
        sap: {
          connect: () => {},
          matches: (id) => id === "one",
          request: async () => new Response(null, { status: 403 }),
          installFor: (id) => {
            linked.push(id)

            return undefined
          },
        },
        invalidate: (id) => invalidated.push(id),
        installations: createAgentInstallations(db),
      })

      broker.login()
      await waitFor(() => broker.status().launchPermissions)

      return broker
    }

    const broker = await open(database.db)
    expect(await broker.agentAction(install)).toEqual({ status: "unavailable" })
    agent.runtime = (path) => {
      if (path === bootstrap) return json({ status: "success", data: { protocol_version: 1, instance_id: "instance" } })

      if (path.endsWith("/authorize"))
        return json({
          status: "success",
          data: {
            allowed: true,
            agent_id: "one",
            manifest_revision: manifest.manifest_revision,
            intent: { kind: "model" },
            skills: [],
          },
        })

      return json({ status: "success", data: manifest })
    }

    const started = deferred<AbortSignal>()
    const finish = deferred<typeof ready>()

    const interrupted = await open(database.db, async (_request, _resource, signal) => {
      started.resolve(signal)

      return finish.promise
    })

    const installing = interrupted.agentAction(install)
    const signal = await started.promise
    interrupted.logout()
    expect(signal.aborted).toBe(true)
    finish.resolve(ready)
    expect(await installing).toEqual({ status: "forbidden" })
    expect(linked).toEqual([])
    expect(createAgentInstallations(database.db).list(scope)).toEqual({})
    interrupted.dispose()

    expect(await broker.agentAction({ ...install, tenantId: "tenant-b" })).toEqual({ status: "forbidden" })
    expect(await broker.agentAction(launch)).toEqual({ status: "missing" })
    expect(await Promise.all([broker.agentAction(install), broker.agentAction(install)])).toEqual([ready, ready])
    expect(calls).toEqual(["install:one"])
    expect(linked).toEqual(["one"])
    expect(callTo(agent, "/api/desktop/runtime/agents/one/manifest")?.headers.get("x-tenant-id")).toBe(scope.tenantId)
    broker.logout()
    broker.dispose()
    database.close()

    const reopened = openDatabase(filename)
    const previous = callsTo(agent, "/api/desktop/runtime/authorize").length
    const restored = await open(reopened.db)

    try {
      const login = callsTo(agent, "/api/desktop/runtime/authorize")
      expect(login).toHaveLength(previous + 1)
      expect(login.at(-1)?.body).toMatchObject({ include_usable_skills: true, intent: { kind: "model" } })
      const catalog = await restored.listWorkbench()
      expect(catalog.status === "ready" && catalog.installed).toEqual(["one"])
      expect(catalog.status === "ready" && catalog.agents.map((item) => item.sap)).toEqual([true, undefined])
      const records = createAgentInstallations(reopened.db)
      expect(records.list({ ...scope, userId: "another" })).toEqual({})
      expect(records.list({ ...scope, tenantId: "another" })).toEqual({})
      const downloads = () => callsTo(agent, "/api/desktop/runtime/agents/one/manifest").length
      const beforeLaunch = downloads()
      expect(restored.status().installed).toEqual([{ id: "one", name: "Analyst" }])
      expect(restored.status().launchPermissions).toEqual([{ id: "one", status: "ready" }])
      const requests = agent.calls.length
      expect(await restored.agentAction(launch)).toEqual(ready)
      const first = checks[0]
      expect(await Promise.all([first({ kind: "model" }), first({ kind: "model" })])).toEqual([true, true])
      expect(await first({ kind: "tool", tool_id: "unlisted" })).toBe(false)
      expect(agent.calls.slice(requests)).toEqual([])
      expect(downloads()).toBe(beforeLaunch)
      reopened.db.$client.exec("UPDATE rsm_agent_install SET manifest = NULL")
      expect(restored.status().installed).toEqual([])
      expect(await restored.agentAction(launch)).toEqual(ready)
      expect(downloads()).toBe(beforeLaunch)
      expect(agent.calls).toHaveLength(requests)
      expect(linked).toEqual(["one"])
      expect(restored.status().installed).toEqual([{ id: "one", name: "Analyst" }])
      manifest.manifest_revision = "rev-2"
      restored.revalidate()
      expect(restored.status().launchPermissions).toBeUndefined()
      expect(await first({ kind: "model" })).toBe(false)
      await waitFor(() => restored.status().launchPermissions)
      expect(await first({ kind: "model" })).toBe(false)
      expect(restored.status().launchPermissions).toEqual([{ id: "one", status: "ready" }])
      expect(records.get(scope, "one")?.manifest?.manifest_revision).toBe("rev-2")
      expect(records.get(scope, "one")?.workspaceRevision).toBe("rev-1")
      expect(await restored.agentAction(launch)).toEqual(ready)
      const issued = callsTo(agent, "/api/desktop/runtime/authorize").length
      manifest.manifest_revision = "rev-3"
      await restored.agentCatalog()
      expect(await restored.agentAction(launch)).toEqual(ready)
      expect(records.get(scope, "one")?.manifest?.manifest_revision).toBe("rev-2")
      expect(callsTo(agent, "/api/desktop/runtime/authorize")).toHaveLength(issued)
      restored.revalidate()
      await waitFor(() => restored.status().launchPermissions)
      expect(records.get(scope, "one")?.manifest?.manifest_revision).toBe("rev-3")
      expect(records.get(scope, "one")?.workspaceRevision).toBe("rev-1")
      // A known new revision supersedes its running binding even if a replacement cannot be installed.
      manifest.manifest_revision = "rev-broken"
      invalidated.length = 0
      restored.revalidate()
      await waitFor(() => restored.status().launchPermissions)
      expect(invalidated).toEqual(["one"])
      expect((await restored.agentAction(launch)).status).toBe("incompatible")
      expect(records.get(scope, "one")?.manifest?.manifest_revision).toBe("rev-3")
      agent.runtime = () => json({ status: "error", code: "distribution_forbidden" }, 403)
      restored.revalidate()
      await waitFor(() => restored.status().launchPermissions)
      const deniedRequests = agent.calls.length
      expect(await restored.agentAction(launch)).toEqual({ status: "forbidden" })
      expect(agent.calls).toHaveLength(deniedRequests)
      expect(calls).toEqual([
        "install:one",
        "launch:one",
        "install:one",
        "launch:one",
        "install:one",
        "launch:one",
        "launch:one",
        "install:one",
      ])
      const saved = records.get(scope, "one")?.manifest

      if (!saved) throw new Error("Missing installed manifest")

      const incompatible = {
        ...saved,
        agent_id: "two",
        compatibility: { executable: false, reason: "tools_not_enumerated", unsupported: ["tools_not_enumerated"] },
        requirements: { ...saved.requirements, tools_enumerated: false },
      }

      agent.runtime = (path) => {
        if (path === bootstrap)
          return json({ status: "success", data: { protocol_version: 1, instance_id: "instance" } })

        if (path.endsWith("/authorize"))
          return json({
            status: "success",
            data: {
              allowed: true,
              agent_id: "two",
              manifest_revision: saved.manifest_revision,
              intent: { kind: "model" },
              skills: [],
            },
          })

        return json({ status: "success", data: incompatible })
      }

      expect((await restored.agentAction({ ...install, id: "two" })).status).toBe("ready")
      expect((await restored.agentAction({ ...launch, id: "two" })).status).toBe("incompatible")
      expect(
        records
          .summaries(scope)
          .map((item) => [item.id, item.name])
          .sort(),
      ).toEqual([
        ["one", "Analyst"],
        ["two", "Analyst"],
      ])
      expect(records.summaries({ ...scope, tenantId: "another" })).toEqual([])
      restored.logout()
      expect(restored.status().launchPermissions).toBeUndefined()
    } finally {
      restored.dispose()
      reopened.close()
      await rm(dir, { recursive: true, force: true }).catch(() => undefined)
    }
  })

  test("verifies the account and its tenant over the loopback flow", async () => {
    const { broker, statuses } = brokerOver(agent)

    expect(() => new RsmStatusChanged({ status: broker.status() })).not.toThrow()
    broker.login()

    const verified = await waitFor(() => {
      const status = broker.status()

      return status.permission?.status === "verified" ? status : undefined
    })

    expect(statuses.map((status) => status.phase)).toContain("authorizing")
    statuses.forEach((status) => expect(() => new RsmStatusChanged({ status })).not.toThrow())
    expect(verified).toMatchObject({
      enabled: true,
      phase: "signed-in",
      remoteLogoutUnconfirmed: false,
      account: { userId: "user-1", displayName: "Member", isPlatformAdmin: false, mustChangePassword: false },
      tenants: [{ id: "tenant-a", code: "a", name: "Tenant A" }],
      tenantId: "tenant-a",
      permission: { status: "verified", permissions: ["project.read"], authorizationMode: "roles" },
    })
    // The renderer snapshot carries no credential.
    expect(JSON.stringify(statuses)).not.toContain("token-1")

    const authorize = new URL(agent.browserURLs[0] ?? "")
    expect(authorize.origin).toBe(agent.origin)
    expect(authorize.pathname).toBe("/auth/desktop/authorize")
    expect(authorize.searchParams.get("client_id")).toBe("rsmdesktop")
    expect(authorize.searchParams.get("code_challenge_method")).toBe("S256")
    expect(authorize.searchParams.get("state")).toBeTruthy()
    expect(authorize.searchParams.get("code_challenge")).toMatch(/^[A-Za-z0-9_-]{43}$/)
    expect(authorize.searchParams.get("redirect_uri")).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/callback\//)

    const exchange = callTo(agent, "/auth/desktop/token")
    expect(exchange?.body).toMatchObject({
      code: "code-1",
      client_id: "rsmdesktop",
      redirect_uri: authorize.searchParams.get("redirect_uri"),
    })
    expect(exchange?.body?.code_verifier).toMatch(/^[A-Za-z0-9_-]{43}$/)

    expect(callTo(agent, "/auth/me")?.headers.get("authorization")).toBe("Bearer token-1")
    expect(callTo(agent, "/auth/context")?.headers.get("authorization")).toBe("Bearer token-1")
    expect(callTo(agent, "/auth/context")?.headers.get("x-tenant-id")).toBe("tenant-a")
    const html = await waitFor(() => agent.browserPages[0])
    expect(html).toContain('href="rongdaai-dev://console/authorized?window=main"')
    expect(html).toContain('window.location.assign(document.getElementById("open-app").href)')
    expect(html).not.toContain("token-1")
    expect(html).not.toContain("code-1")
  })

  test("waits for account verification before showing the successful browser callback", async () => {
    const reply = agent.me()
    const account = deferred<Reply>()
    agent.me = () => account.promise
    const { broker } = brokerOver(agent)

    broker.login()
    await waitFor(() => callTo(agent, "/auth/me"))
    expect(broker.status().phase).toBe("verifying")
    expect(agent.browserPages).toHaveLength(0)

    account.resolve(reply)
    const html = await waitFor(() => agent.browserPages[0])
    expect(broker.status().phase).toBe("signed-in")
    expect(html).toContain("Sign-in successful")
    expect(html).toContain("<script>")
  })

  test("sign-in offers the RDAI button and automatic launch in a verification build", async () => {
    const { broker } = brokerOver(agent, redirectTo(agent), undefined, {
      returnUrl: () => authorizationReturnUrl("prod", "main", "RDAI"),
    })

    broker.login()
    const html = await waitFor(() => agent.browserPages[0])
    expect(html).toContain('id="open-app" href="rongdaai://console/authorized?window=main">Open app</a>')
    expect(html).toContain('window.location.assign(document.getElementById("open-app").href)')
    expect(html).not.toContain("token-1")
  })

  test("returns directly to the initiating app when it has no registered URL scheme", async () => {
    const focused: boolean[] = []

    const { broker } = brokerOver(agent, redirectTo(agent), undefined, {
      returnUrl: () => authorizationReturnUrl("prod", "main", "微信开发者工具"),
      focus: () => focused.push(true),
    })

    broker.login()
    const html = await waitFor(() => agent.browserPages[0])
    expect(html).toContain("Sign-in successful")
    expect(html).not.toContain("window.location.assign")
    expect(focused).toEqual([true])
  })

  test.each(["token", "me"] as const)("shows a failed browser callback when %s fails", async (stage) => {
    agent[stage] = () => json({ status: "error" }, 503)
    const { broker } = brokerOver(agent)

    broker.login()
    const html = await waitFor(() => agent.browserPages[0])
    expect(broker.status().phase).toBe("signed-out")
    expect(html).toContain("Sign-in not completed")
    expect(html).not.toContain("<script>")
    expect(callsTo(agent, "/auth/desktop/token")).toHaveLength(1)
  })

  test("signs in and clears the identity on logout without enterprise mode", async () => {
    delete process.env.OPENCODE_FLAGS
    const { broker } = brokerOver(agent)

    expect(broker.status()).toMatchObject({ enabled: false, phase: "signed-out" })
    expect(agent.calls).toEqual([])
    expect(agent.browserURLs).toEqual([])
    broker.login()
    await waitFor(() => broker.status().account ?? undefined)
    expect(broker.status()).toMatchObject({ enabled: false, phase: "signed-in", account: { username: "member" } })
    expect(broker.logout()).toMatchObject({ phase: "signed-out", account: null })
  })

  test("keeps login and model sync available when enterprise settings are explicitly disabled", async () => {
    process.env.OPENCODE_FLAGS = "rsm_desktop,-rsm_desktop"
    const applied: (RsmModel.Managed | null)[] = []

    const { broker } = brokerOver(agent, redirectTo(agent), undefined, {
      modelSync: true,
      modelConfig: (config) => applied.push(config),
    })

    agent.model = () => json({ status: "success", data: managed })

    expect(broker.status()).toMatchObject({ enabled: false, modelSync: true, phase: "signed-out" })
    broker.login()
    await waitFor(() => (broker.status().model.status === "ready" ? true : undefined))
    expect(broker.status()).toMatchObject({ enabled: false, phase: "signed-in", account: { username: "member" } })
    expect(applied).toEqual([managed])
    expect(broker.logout()).toMatchObject({ enabled: false, phase: "signed-out", account: null })
    expect(applied.at(-1)).toBeNull()
  })

  test("keeps waiting when the redirect state does not match", async () => {
    let wrongStateStatus = 0

    const { broker } = brokerOver(agent, (url) => {
      agent.browserURLs.push(url)
      const authorize = new URL(url)
      const callback = new URL(authorize.searchParams.get("redirect_uri") ?? "")
      callback.searchParams.set("code", "forged")
      callback.searchParams.set("state", "forged")

      return fetch(callback)
        .then(async (response) => {
          wrongStateStatus = response.status
          agent.browserPages.push(await response.text())
          callback.searchParams.set("code", "code-1")
          callback.searchParams.set("state", authorize.searchParams.get("state") ?? "")
          await fetch(callback)
        })
        .then(
          () => undefined,
          () => undefined,
        )
    })

    broker.login()

    await waitFor(() => (broker.status().permission?.status === "verified" ? true : undefined))
    expect(wrongStateStatus).toBe(400)
    expect(agent.browserPages[0]).toContain("Sign-in not completed")
    expect(agent.browserPages[0]).toContain('href="rongdaai-dev://console/authorized?window=main"')
    expect(agent.browserPages[0]).not.toContain("<script>")
    expect(callTo(agent, "/auth/desktop/token")?.body?.code).toBe("code-1")
  })

  test("returns to a clean signed-out state after the browser flow is declined", async () => {
    const { broker } = brokerOver(agent, (url) => {
      agent.browserURLs.push(url)
      const authorize = new URL(url)
      const callback = new URL(authorize.searchParams.get("redirect_uri") ?? "")
      callback.searchParams.set("error", "access_denied")
      callback.searchParams.set("state", authorize.searchParams.get("state") ?? "")

      return fetch(callback)
        .then((response) => response.text())
        .then((html) => agent.browserPages.push(html))
        .then(
          () => undefined,
          () => undefined,
        )
    })

    broker.login()

    const cancelled = await waitFor(() => {
      const status = broker.status()

      return status.phase === "signed-out" && status.failure ? status : undefined
    })

    expect(cancelled.failure).toEqual({ code: "authorization-cancelled" })
    const html = await waitFor(() => agent.browserPages[0])
    expect(html).toContain("Sign-in not completed")
    expect(html).toContain('href="rongdaai-dev://console/authorized?window=main"')
    expect(html).not.toContain("<script>")

    // Signing in again uses a fresh attempt and a fresh state token.
    agent.browserURLs.length = 0
    const second = brokerOver(agent, redirectTo(agent, "code-2"))
    second.broker.login()
    await waitFor(() => (second.broker.status().permission?.status === "verified" ? true : undefined))
    expect(new URL(agent.browserURLs[0] ?? "").searchParams.get("state")).toBeTruthy()
    expect(callTo(agent, "/auth/desktop/token")?.body?.code).toBe("code-2")
  })

  test("cancels a pending browser flow without wedging the next one", async () => {
    const { broker } = brokerOver(agent, (url) => {
      agent.browserURLs.push(url)
    })

    broker.login()
    await waitFor(() => (broker.status().phase === "authorizing" ? true : undefined))
    broker.cancelLogin()
    expect(broker.status()).toMatchObject({ phase: "signed-out" })

    const redirect = redirectTo(agent, "code-2")
    const { broker: second } = brokerOver(agent, redirect)
    second.login()
    await waitFor(() => (second.status().permission?.status === "verified" ? true : undefined))

    expect(broker.status().phase).toBe("signed-out")
    expect(callTo(agent, "/auth/desktop/token")?.body?.code).toBe("code-2")
  })

  test("revokes the session when verification is cancelled after the exchange", async () => {
    const account = deferred<Reply>()
    agent.me = () => account.promise

    const { broker } = brokerOver(agent)
    broker.login()
    await waitFor(() => (callTo(agent, "/auth/me") ? true : undefined))

    broker.cancelLogin()
    expect(broker.status()).toMatchObject({ phase: "signed-out", account: null })
    const html = await waitFor(() => agent.browserPages[0])
    expect(html).toContain("Sign-in not completed")
    expect(html).not.toContain("<script>")

    const logout = await waitFor(() => callTo(agent, "/auth/logout"))
    expect(logout.headers.get("authorization")).toBe("Bearer token-1")

    // The cancelled attempt's late answer never reaches the account view.
    account.resolve(
      json({
        status: "success",
        user: { id: "user-1", username: "member", display_name: "Member" },
        tenants: [{ id: "tenant-a", code: "a", name: "Tenant A" }],
      }),
    )
    await Bun.sleep(20)
    expect(broker.status()).toMatchObject({ phase: "signed-out", account: null })
  })

  test("reports an unregistered client", async () => {
    agent.token = () => json({ status: "error", code: "invalid_client", message: "unknown client" }, 400)
    const { broker } = brokerOver(agent)

    broker.login()

    const failed = await waitFor(() => {
      const status = broker.status()

      return status.phase === "signed-out" && status.failure ? status : undefined
    })

    expect(failed.failure).toEqual({ code: "client-unregistered", message: "unknown client" })
  })

  test("refuses a redirect that would carry the Bearer elsewhere", async () => {
    agent.me = () => Response.redirect("http://127.0.0.1:1/elsewhere", 302)
    const { broker } = brokerOver(agent)

    broker.login()

    const failed = await waitFor(() => {
      const status = broker.status()

      return status.phase === "signed-out" && status.failure ? status : undefined
    })

    expect(failed.failure?.code).toBe("unverified")
    expect(() => new RsmStatusChanged({ status: failed })).not.toThrow()
  })

  test("lets the user choose among effective tenants and ignores the replaced request", async () => {
    agent.me = () =>
      json({
        status: "success",
        user: { id: "user-1", username: "member", display_name: "Member" },
        tenants: [
          { id: "tenant-a", code: "a", name: "Tenant A" },
          { id: "tenant-b", code: "b", name: "Tenant B" },
        ],
      })
    const pendingA = deferred<Reply>()
    agent.context = (tenantId) =>
      tenantId === "tenant-a" ? pendingA.promise : json({ status: "success", effective_permissions: ["b.read"] })

    const { broker } = brokerOver(agent)
    broker.login()
    await waitFor(() => (broker.status().phase === "signed-in" ? true : undefined))

    expect(broker.status()).toMatchObject({
      tenantId: null,
      permission: { status: "unavailable", reason: "no-selection" },
    })

    broker.selectTenant("tenant-a")
    const selectedB = broker.selectTenant("tenant-b")
    expect(selectedB).toMatchObject({ tenantId: "tenant-b", permission: { status: "loading" } })

    await waitFor(() => (broker.status().permission?.status === "verified" ? true : undefined))
    pendingA.resolve(json({ status: "success", effective_permissions: ["a.read"] }))
    await Bun.sleep(20)

    expect(broker.status()).toMatchObject({
      tenantId: "tenant-b",
      permission: { status: "verified", permissions: ["b.read"] },
    })
    expect(() => broker.selectTenant("tenant-c")).toThrow("invalid-tenant")
  })

  test("drops a tenant that the refreshed account list no longer contains", async () => {
    const { broker } = brokerOver(agent)
    broker.login()
    await waitFor(() => (broker.status().permission?.status === "verified" ? true : undefined))
    const contexts = callsTo(agent, "/auth/context").length

    agent.me = () =>
      json({
        status: "success",
        user: { id: "user-1", username: "member", display_name: "Member" },
        tenants: [{ id: "tenant-b", code: "b", name: "Tenant B" }],
      })
    broker.revalidate()

    const refreshed = await waitFor(() => {
      const status = broker.status()

      return status.phase === "signed-in" && status.permission?.status === "unavailable" ? status : undefined
    })

    expect(refreshed.tenantId).toBeNull()
    expect(callsTo(agent, "/auth/context")).toHaveLength(contexts)
  })

  test("refreshes the account list when the membership is revoked", async () => {
    const { broker } = brokerOver(agent)
    const tenantA = { id: "tenant-a", code: "a", name: "Tenant A" }
    const tenantB = { id: "tenant-b", code: "b", name: "Tenant B" }
    let accountReads = 0
    agent.me = () =>
      json({
        status: "success",
        user: { id: "user-1", username: "member", display_name: "Member" },
        tenants: ++accountReads === 3 ? [tenantB] : [tenantA],
      })

    broker.login()
    await waitFor(() => (broker.status().permission?.status === "verified" ? true : undefined))

    agent.context = () => json({ status: "error", code: "membership_revoked" }, 403)
    broker.revalidate()

    const settled = await waitFor(() => {
      const status = broker.status()

      return status.phase === "signed-in" && status.permission?.status === "unavailable" ? status : undefined
    })

    expect(settled.tenants.map((tenant) => tenant.id)).toEqual(["tenant-b"])
    expect(settled.tenantId).toBeNull()
    expect(accountReads).toBe(3)

    // The tenant the refreshed account no longer contains is never queried again.
    const contexts = callsTo(agent, "/auth/context").length
    await Bun.sleep(20)
    expect(callsTo(agent, "/auth/context")).toHaveLength(contexts)
  })

  test("reports a restricted session and releases local SAP access when the tenant read is refused", async () => {
    const attached: boolean[] = []

    const { broker } = brokerOver(agent, redirectTo(agent), undefined, {
      sap: {
        connect: (login) => attached.push(!!login),
        matches: () => false,
        installFor: () => undefined,
        request: async () => new Response(null, { status: 403 }),
      },
    })

    broker.login()
    await waitFor(() => (broker.status().permission?.status === "verified" ? true : undefined))

    const reads = callsTo(agent, "/auth/me").length
    agent.context = () => json({ status: "error", code: "password_change_required" }, 403)
    broker.revalidate()

    const settled = await waitFor(() => {
      const status = broker.status()

      return status.phase === "signed-in" && status.permission?.status === "failed" ? status : undefined
    })

    expect(settled.permission?.status === "failed" ? settled.permission.failure.code : undefined).toBe(
      "password-change-required",
    )
    expect(attached).toEqual([true, false])
    // A restricted session is still a valid session: the tenant list is not re-read as if the membership were gone.
    expect(callsTo(agent, "/auth/me")).toHaveLength(reads + 1)
    expect(settled.tenants.map((tenant) => tenant.id)).toEqual(["tenant-a"])
  })

  test("ends the session when the native session expired", async () => {
    const { broker } = brokerOver(agent)
    broker.login()
    await waitFor(() => (broker.status().permission?.status === "verified" ? true : undefined))

    agent.context = () => json({ status: "error", code: "unauthorized" }, 401)
    broker.revalidate()
    // Revalidation reads the account first; the expired session is reported by the account read too.
    agent.me = () => json({ status: "error", code: "unauthorized" }, 401)

    await waitFor(() => (broker.status().phase === "signed-out" ? true : undefined))
    expect(broker.status()).toMatchObject({ account: null, tenantId: null, failure: { code: "session-expired" } })
  })

  test("reports whether the remote session was really revoked", async () => {
    const { broker } = brokerOver(agent)
    broker.login()
    await waitFor(() => (broker.status().permission?.status === "verified" ? true : undefined))

    broker.logout()
    expect(broker.status()).toMatchObject({ phase: "signed-out", account: null, remoteLogoutUnconfirmed: false })
    await waitFor(() => (callTo(agent, "/auth/logout") ? true : undefined))
    await Bun.sleep(20)
    expect(broker.status().remoteLogoutUnconfirmed).toBe(false)
  })

  test("counts a logout whose credential the server no longer accepts as revoked", async () => {
    const { broker } = brokerOver(agent)
    broker.login()
    await waitFor(() => (broker.status().permission?.status === "verified" ? true : undefined))

    // The server refuses a write whose Bearer no longer authenticates with `cross_origin`, not `unauthorized`.
    agent.logout = () => json({ status: "error", code: "cross_origin" }, 403)
    broker.logout()

    const settled = await waitFor(() => {
      const status = broker.status()

      return status.phase === "signed-out" && callTo(agent, "/auth/logout") ? status : undefined
    })

    await Bun.sleep(20)
    expect(broker.status().remoteLogoutUnconfirmed).toBe(false)
    expect(settled.account).toBeNull()
  })

  test("marks a logout the server never confirmed", async () => {
    const { broker } = brokerOver(agent)
    broker.login()
    await waitFor(() => (broker.status().permission?.status === "verified" ? true : undefined))

    agent.logout = () => json({ status: "error" }, 500)
    broker.logout()

    const unconfirmed = await waitFor(() => {
      const status = broker.status()

      return status.remoteLogoutUnconfirmed ? status : undefined
    })

    expect(unconfirmed.phase).toBe("signed-out")
    expect(unconfirmed.account).toBeNull()
  })

  test("abandons an unanswered browser flow and lets the next attempt start clean", async () => {
    const { broker } = brokerOver(agent, () => {}, 20)

    broker.login()

    const timedOut = await waitFor(() => {
      const status = broker.status()

      return status.phase === "signed-out" && status.failure?.code === "authorization-timeout" ? status : undefined
    })

    expect(timedOut.account).toBeNull()

    agent.browserURLs.length = 0
    const { broker: second } = brokerOver(agent, redirectTo(agent, "code-2"))
    second.login()
    await waitFor(() => (second.status().permission?.status === "verified" ? true : undefined))
    expect(callTo(agent, "/auth/desktop/token")?.body?.code).toBe("code-2")
  })

  test("reports a browser that could not be launched", async () => {
    const { broker } = brokerOver(agent, () => {
      throw new Error("no browser")
    })

    broker.login()

    const failed = await waitFor(() => {
      const status = broker.status()

      return status.phase === "signed-out" && status.failure ? status : undefined
    })

    expect(failed.failure?.code).toBe("authorization-failed")
    expect(callTo(agent, "/auth/desktop/token")).toBeUndefined()
  })

  test("does not sign in when the attempt was cancelled while the listener was binding", async () => {
    const { broker } = brokerOver(agent)
    broker.login()
    broker.cancelLogin()

    await Bun.sleep(50)
    expect(broker.status()).toMatchObject({ phase: "signed-out", account: null })
    expect(callTo(agent, "/auth/desktop/token")).toBeUndefined()
  })

  test("aims a signed-out window at the entered origin before it signs in", async () => {
    const other = startAgent()
    const { broker } = brokerOver(agent)

    try {
      expect(broker.status().origin).toBe(agent.origin)
      expect(broker.setServer(` ${other.origin}/ `)).toMatchObject({ phase: "signed-out", origin: other.origin })
      expect(broker.status().origin).toBe(other.origin)

      broker.login()
      await waitFor(() => (broker.status().permission?.status === "verified" ? true : undefined))

      const authorize = new URL(agent.browserURLs.at(-1) ?? "")
      expect(authorize.origin).toBe(other.origin)
      expect(callsTo(other, "/auth/desktop/token")).toHaveLength(1)
      expect(callsTo(agent, "/auth/desktop/token")).toHaveLength(0)
    } finally {
      other.stop()
    }
  })

  test("refuses an origin the authorization could leak through, keeping the current one", () => {
    const { broker } = brokerOver(agent)

    expect(() => broker.setServer("https://user:pass@rd.rsmxm.example")).toThrow(RsmBrokerError)
    expect(() => broker.setServer("rd.rsmxm.example")).toThrow(RsmBrokerError)
    expect(broker.status().origin).toBe(agent.origin)
  })

  test("does not re-aim a window that already holds a session", async () => {
    const other = startAgent()
    const { broker } = brokerOver(agent)

    try {
      broker.login()
      await waitFor(() => (broker.status().permission?.status === "verified" ? true : undefined))

      expect(() => broker.setServer(other.origin)).toThrow(RsmBrokerError)
      expect(broker.status().origin).toBe(agent.origin)
    } finally {
      other.stop()
    }
  })

  test.each([false, true])("keeps the account workspace without a model; model sync: %s", async (modelSync) => {
    const starts: unknown[] = []
    const stopped: boolean[] = []
    agent.runtime = () => json({ status: "success", data: { protocol_version: 1, instance_id: "instance-1" } })

    const { broker } = brokerOver(agent, redirectTo(agent), undefined, {
      modelSync,
      account: {
        start: async (identity) => {
          starts.push(identity)

          return true
        },
        stop: () => stopped.push(true),
        endpoint: () => undefined,
      },
    })

    broker.login()
    await waitFor(() => broker.status().launchPermissions)

    if (modelSync) await waitFor(() => (broker.status().model.status === "failed" ? true : undefined))
    expect(starts).toEqual([{ origin: agent.origin, instanceId: "instance-1", userId: "user-1", tenantId: "tenant-a" }])
    expect(callsTo(agent, "/api/desktop/runtime/model-config")).toHaveLength(modelSync ? 1 : 0)
    expect(stopped).toHaveLength(0)
    broker.logout()
    expect(stopped).toHaveLength(1)
    broker.dispose()
  })

  test("syncs the managed model after sign-in without exposing its key", async () => {
    const applied: (RsmModel.Managed | null)[] = []
    const starts: unknown[] = []

    const { broker, statuses } = brokerOver(agent, redirectTo(agent), undefined, {
      modelSync: true,
      modelConfig: (config) => applied.push(config),
      account: {
        start: async (identity) => {
          starts.push(identity)

          return true
        },
        stop: () => {},
        endpoint: () => ({
          url: "http://127.0.0.1:40123",
          directory: "/Users/member/project",
          name: "Account workspace",
        }),
      },
    })

    agent.model = () => json({ status: "success", data: managed })
    agent.runtime = () => json({ status: "success", data: { protocol_version: 1, instance_id: "instance-1" } })

    broker.login()

    const ready = await waitFor(() => {
      const status = broker.status()

      return status.model.status === "ready" ? status : undefined
    })

    expect(ready.model).toEqual({
      status: "ready",
      tenantId: "tenant-a",
      providerId: "deepseek",
      providerName: "DeepSeek",
      modelId: "deepseek-chat",
      modelName: "DeepSeek Chat",
      protocol: "deepseek",
    })
    expect(callTo(agent, "/api/desktop/runtime/model-config")?.headers.get("authorization")).toBe("Bearer token-1")
    expect(callTo(agent, "/api/desktop/runtime/model-config")?.headers.get("x-tenant-id")).toBe("tenant-a")
    expect(applied).toEqual([managed])
    await waitFor(() => (starts.length === 1 ? true : undefined))
    expect(starts).toEqual([{ origin: agent.origin, instanceId: "instance-1", userId: "user-1", tenantId: "tenant-a" }])
    expect(ready.runtimes).toContainEqual({
      key: "rsm-account",
      url: "http://127.0.0.1:40123",
      directory: "/Users/member/project",
      name: "Account workspace",
    })
    expect(JSON.stringify(statuses)).not.toContain(managed.api_key)
    broker.dispose()
  })

  test("reads the model again after revalidation verifies the tenant", async () => {
    const { broker } = brokerOver(agent, redirectTo(agent), undefined, { modelSync: true, modelConfig: () => {} })

    agent.model = () => json({ status: "success", data: managed })

    broker.login()
    await waitFor(() => (broker.status().model.status === "ready" ? true : undefined))

    broker.revalidate()
    await waitFor(() =>
      callsTo(agent, "/api/desktop/runtime/model-config").length === 2 &&
      broker.status().permission?.status === "verified"
        ? true
        : undefined,
    )

    expect(callsTo(agent, "/api/desktop/runtime/model-config")).toHaveLength(2)
    broker.dispose()
  })

  test("retries a refused model only through an explicit refresh", async () => {
    const applied: (RsmModel.Managed | null)[] = []

    const { broker } = brokerOver(agent, redirectTo(agent), undefined, {
      modelSync: true,
      modelConfig: (config) => applied.push(config),
    })

    agent.model = () => json({ status: "error", code: "distribution_forbidden" }, 403)

    broker.login()

    const failed = await waitFor(() => {
      const status = broker.status()

      return status.model.status === "failed" ? status : undefined
    })

    expect(failed.model).toMatchObject({ status: "failed", failure: { code: "model-forbidden" } })
    expect(applied).toEqual([null])

    agent.model = () => json({ status: "success", data: managed })
    expect(broker.refreshModel()).toMatchObject({ model: { status: "loading", refresh: true } })

    await waitFor(() => (broker.status().model.status === "ready" ? true : undefined))
    expect(applied).toEqual([null, managed])
    broker.dispose()
  })

  test("refuses a masked key or an unsupported protocol instead of installing a model", async () => {
    const { broker } = brokerOver(agent, redirectTo(agent), undefined, {
      modelSync: true,
      modelConfig: () => {},
    })

    agent.model = () => json({ status: "success", data: { ...managed, api_key: "sk-****" } })
    broker.login()

    const masked = await waitFor(() => {
      const status = broker.status()

      return status.model.status === "failed" ? status : undefined
    })

    expect(masked.model).toMatchObject({ status: "failed", failure: { code: "model-invalid" } })

    agent.model = () =>
      json({
        status: "success",
        data: { ...managed, provider: { ...managed.provider, protocol: "custom" } },
      })
    broker.refreshModel()

    const unsupported = await waitFor(() => {
      const status = broker.status()

      return status.model.status === "failed" && status.model.failure.code === "model-protocol-unsupported"
        ? status
        : undefined
    })

    expect(unsupported.model).toMatchObject({ status: "failed", failure: { code: "model-protocol-unsupported" } })
    broker.dispose()
  })

  test("keeps the applied model through a network refresh failure and replaces it on retry", async () => {
    const applied: (RsmModel.Managed | null)[] = []

    const { broker } = brokerOver(agent, redirectTo(agent), undefined, {
      modelSync: true,
      modelConfig: (config) => applied.push(config),
    })

    agent.model = () => json({ status: "success", data: managed })

    broker.login()
    await waitFor(() => (broker.status().model.status === "ready" ? true : undefined))

    agent.model = () => json({ status: "error" }, 500)
    broker.refreshModel()

    const failed = await waitFor(() => {
      const status = broker.status()

      return status.model.status === "failed" ? status : undefined
    })

    expect(failed.model).toMatchObject({
      status: "failed",
      providerName: "DeepSeek",
      modelName: "DeepSeek Chat",
      failure: { code: "model-network" },
    })
    expect(applied).toEqual([managed])

    agent.model = () => json({ status: "success", data: { ...managed, api_key: "sk-next-synthetic-key" } })
    broker.refreshModel()

    const refreshed = await waitFor(() => {
      const status = broker.status()

      return status.model.status === "ready" ? status : undefined
    })

    expect(refreshed.model).toMatchObject({ status: "ready", modelId: "deepseek-chat" })
    expect(applied.map((config) => config?.api_key)).toEqual([managed.api_key, "sk-next-synthetic-key"])
    broker.dispose()
  })

  test("releases the model when a late answer arrives after logout", async () => {
    const applied: (RsmModel.Managed | null)[] = []
    let stopped = 0
    const pending = deferred<Reply>()
    const requested = deferred<boolean>()

    const { broker } = brokerOver(agent, redirectTo(agent), undefined, {
      modelSync: true,
      modelConfig: (config) => applied.push(config),
      account: {
        start: async () => true,
        stop: () => {
          stopped++
        },
        endpoint: () => undefined,
      },
    })

    agent.model = () => {
      requested.resolve(true)

      return pending.promise
    }

    broker.login()
    await requested.promise
    broker.logout()
    pending.resolve(json({ status: "success", data: managed }))
    await Bun.sleep(20)

    expect(applied).toEqual([null])
    expect(stopped).toBeGreaterThan(0)
    expect(broker.status()).toMatchObject({ phase: "signed-out", model: { status: "idle" } })
    broker.dispose()
  })

  test("refuses a refresh when model sync is off and never asks the server", async () => {
    const { broker } = brokerOver(agent)

    broker.login()
    await waitFor(() => (broker.status().permission?.status === "verified" ? true : undefined))

    expect(() => broker.refreshModel()).toThrow(RsmBrokerError)
    expect(callTo(agent, "/api/desktop/runtime/model-config")).toBeUndefined()
    expect(broker.status()).toMatchObject({ modelSync: false, model: { status: "idle" } })
    broker.dispose()
  })

  test("invalidates pending catalog reads on revalidation and expires a session during a page refresh", async () => {
    const root = await mkdtemp(path.join(tmpdir(), "rsm-catalog-identity-"))
    const { broker } = brokerOver(agent, redirectTo(agent), undefined, { resourceRoot: root })
    const pending = deferred<Response>()
    const tool = { resource_id: "builtin:read", name: "Read", description: "" }
    agent.runtime = (url) => {
      if (url === "/api/tools") return pending.promise

      if (url === "/api/skills") return json({ status: "success", skills: [] })

      return json({}, 404)
    }

    try {
      broker.login()
      await waitFor(() => callTo(agent, "/api/tools"))
      await waitFor(() => {
        const page = broker.catalogSnapshot()

        return page.status === "ready" && page.skills.status === "ready" ? page : undefined
      })
      expect(broker.catalogSnapshot()).toMatchObject({ tools: { status: "loading", items: [] } })
      const old = broker.agentCatalog()
      agent.runtime = (url) => json({}, url === "/api/tools" ? 403 : 404)
      broker.revalidate()
      expect(broker.catalogSnapshot()).toEqual({ status: "forbidden" })
      await waitFor(() => callsTo(agent, "/api/tools")[1])
      pending.resolve(json({ status: "success", tools: [tool] }))
      expect((await old).status).not.toBe("ready")
      await waitFor(() => {
        const page = broker.catalogSnapshot()

        return page.status === "ready" && page.tools.status === "forbidden" && page.skills.status === "unavailable"
          ? page
          : undefined
      })
      expect(broker.catalogSnapshot()).toMatchObject({ tools: { status: "forbidden", items: [] } })
      agent.runtime = (url) => json({}, url === "/api/skills" ? 401 : 404)
      broker.catalogSnapshot("skills")
      await waitFor(() => broker.status().failure ?? undefined)
      expect(broker.status()).toMatchObject({ phase: "signed-out", failure: { code: "session-expired" } })
      expect(broker.catalogSnapshot()).toEqual({ status: "expired" })
    } finally {
      pending.resolve(json({}, 404))
      broker.dispose()
      await rm(root, { recursive: true, force: true })
    }
  })

  test("syncs public resources at login with no installations and isolates a refused list", async () => {
    const root = await mkdtemp(path.join(tmpdir(), "rsm-catalog-"))
    const database = openDatabase(path.join(root, "drafts.sqlite"))
    const installations = createAgentInstallations(database.db)
    const changes: string[] = []

    const { broker } = brokerOver(agent, redirectTo(agent), undefined, {
      installations,
      resourceRoot: root,
      onCatalogChange: (section) => changes.push(section),
    })

    const builtin = {
      resource_id: "builtin:docs",
      name: "docs",
      description: "Docs",
      authorization_source: "public_builtin",
      enabled: true,
    }

    const shared = {
      ...builtin,
      resource_id: "local:other",
      name: "other",
      authorization_source: "shared",
      enabled: false,
    }

    const tool = { resource_id: "builtin:read", name: "read", description: "Read", personal: { token: "private" } }
    let refused = false
    const bootstrap = deferred<void>()
    const skills = deferred<void>()
    const hold = deferred<Response>()
    agent.runtime = async (url) => {
      if (url.endsWith("/bootstrap")) {
        await bootstrap.promise

        return json({ status: "success", data: { protocol_version: 1, instance_id: "instance" } })
      }

      if (url === "/api/tools") return json({ status: "success", tools: [tool, tool] })

      if (url === "/api/skills") {
        await skills.promise

        if (refused) return json({ status: "error" }, 403)

        return json({
          status: "success",
          skills: [
            shared,
            builtin,
            shared,
            { ...shared, resource_id: "local:personal", layer: "user" },
            { ...shared, resource_id: "private:a", authorization_source: "private" },
            { ...builtin, resource_id: "builtin:secret", authorization_source: "restricted_builtin" },
            { ...builtin, resource_id: "builtin:private", private: true },
          ],
        })
      }

      if (url === "/api/experimental/desktop-resources/skill-package") return hold.promise

      return json({}, 404)
    }

    try {
      expect(await broker.agentCatalog()).toEqual({ status: "expired" })
      broker.login()

      for (const route of ["/api/skills", "/api/tools"]) {
        const call = await waitFor(() => callTo(agent, route))
        expect(call.headers.get("authorization")).toBe("Bearer token-1")
        expect(call.headers.get("x-tenant-id")).toBe("tenant-a")
      }

      await waitFor(() => changes.find((section) => section === "tools"))
      expect(broker.catalogSnapshot()).toMatchObject({
        status: "ready",
        tools: { status: "ready", items: [{ id: "builtin:read" }] },
        skills: { status: "loading", items: [] },
      })
      skills.resolve()
      await waitFor(() => changes.find((section) => section === "skills"))
      const preview = broker.catalogSnapshot()
      expect(preview).toMatchObject({
        skills: { status: "ready", items: [{ id: "builtin:docs", state: "syncing" }, { state: "disabled" }] },
      })
      bootstrap.resolve()
      await waitFor(() => broker.status().launchPermissions)
      expect(broker.status().installed).toEqual([])
      await waitFor(() => callTo(agent, "/api/experimental/desktop-resources/skill-package"))
      const reads = [broker.agentCatalog(), broker.agentCatalog()]
      hold.resolve(json({ status: "error" }, 404))
      const [first, second] = await Promise.all(reads)
      expect(first).toEqual(second)
      expect(broker.catalogSnapshot()).toEqual(first)
      expect(changes.filter((section) => section === "skills")).toHaveLength(2)
      expect(callsTo(agent, "/api/tools")).toHaveLength(1)
      expect(callsTo(agent, "/api/skills")).toHaveLength(1)
      expect(callsTo(agent, "/api/experimental/desktop-resources/skill-package")).toHaveLength(1)
      expect(first).toEqual({
        status: "ready",
        skills: {
          status: "ready",
          items: [
            { id: "builtin:docs", name: "docs", description: "Docs", source: "public_builtin", state: "catalog-only" },
            { id: "local:other", name: "other", description: "Docs", source: "shared", state: "disabled" },
          ],
        },
        tools: { status: "ready", items: [{ id: "builtin:read", name: "read", description: "Read", explicit: false }] },
      })
      const files = await Array.fromAsync(new Bun.Glob("*/.rdai/tools/catalog.json").scan({ cwd: root, dot: true }))
      expect(files).toHaveLength(1)
      const stored = await Bun.file(path.join(root, files[0])).text()
      expect(stored).toContain("builtin:read")
      expect(stored).not.toContain("private")
      expect(stored).not.toContain("token-1")
      const tools = deferred<Response>()
      const runtime = agent.runtime
      agent.runtime = (url) => (url === "/api/tools" ? tools.promise : runtime(url))
      expect(broker.catalogSnapshot("tools")).toMatchObject({
        tools: { status: "refreshing", items: [{ id: "builtin:read" }] },
      })
      broker.catalogSnapshot("tools")
      await waitFor(() => callsTo(agent, "/api/tools")[1])
      const updated = broker.agentCatalog()
      tools.resolve(json({ status: "success", tools: [] }))
      await updated
      expect(broker.catalogSnapshot()).toMatchObject({ tools: { status: "ready", items: [] } })
      expect(callsTo(agent, "/api/tools")).toHaveLength(2)
      expect(callsTo(agent, "/api/skills")).toHaveLength(1)
      expect(callsTo(agent, "/api/experimental/desktop-resources/skill-package")).toHaveLength(1)
      agent.runtime = runtime
      refused = true
      const next = await broker.agentCatalog()
      expect(next).toMatchObject({
        status: "ready",
        skills: { status: "forbidden", items: [] },
        tools: { status: "ready" },
      })
      const pending = deferred<Response>()
      agent.runtime = (url) => (url === "/api/tools" ? pending.promise : json({}, 403))
      const late = broker.agentCatalog()
      await waitFor(() => callsTo(agent, "/api/tools")[3])
      broker.logout()
      pending.resolve(json({ status: "success", tools: [tool] }))
      expect((await late).status).not.toBe("ready")
      expect(broker.catalogSnapshot()).toEqual({ status: "expired" })
    } finally {
      bootstrap.resolve()
      skills.resolve()
      hold.resolve(json({}, 404))
      broker.dispose()
      database.close()
      await rm(root, { recursive: true, force: true })
    }
  })
})
