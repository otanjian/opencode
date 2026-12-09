import { afterEach, beforeEach, describe, expect, test } from "bun:test"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"
import { openDatabase } from "../storage/database"
import { createDesktopRuntime } from "./runtime"
import { createAgentInstallations } from "./installations"
import type { RsmAgentRequest, RsmStatus } from "../../shared/ipc-rpc/rsm"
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
  token: (body?: TokenRequest) => Reply
  me: () => Reply
  context: (tenantId: string) => Reply
  runtime: (path: string) => Reply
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
    token: () => json({ status: "success", token: "token-1" }),
    me: () =>
      json({
        status: "success",
        user: { id: "user-1", username: "member", display_name: "Member" },
        tenants: [{ id: "tenant-a", code: "a", name: "Tenant A" }],
      }),
    context: () => json({ status: "success", effective_permissions: ["project.read"], authorization_mode: "roles" }),
    runtime: () => json({ status: "error", code: "feature_unavailable" }, 503),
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

      if (url.pathname.startsWith("/api/desktop/runtime/")) return agent.runtime(url.pathname)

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

    return fetch(callback).then(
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
  options: Pick<RsmBrokerOptions, "runtime" | "installations"> = {},
) {
  const statuses: RsmStatus[] = []

  const broker: RsmBroker = createRsmBroker({
    openExternal: (url) => Promise.resolve().then(() => browser(url)),
    onChange: (status) => statuses.push(status),
    authorizeTimeoutMs,
    ...options,
  })

  return { broker, statuses }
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
      command: async () => {
        throw new Error("Installing must not start a model service")
      },
      credential: () => {},
      changed: () => {},
    })

    const runtime: NonNullable<RsmBrokerOptions["runtime"]> = async (
      input,
      resource,
      signal,
      authorize,
      getPackage,
    ) => {
      if (resource.agent_id === "two") return native.activate(input, resource, signal, authorize, getPackage)

      if (input.action === "install")
        expect((await native.activate(input, resource, signal, authorize, getPackage)).status).toBe("ready")
      calls.push(input.action + ":" + resource.agent_id)

      return ready
    }

    const open = async (db: typeof database.db, activate = runtime) => {
      const { broker } = brokerOver(agent, redirectTo(agent), undefined, {
        runtime: activate,
        installations: createAgentInstallations(db),
      })

      broker.login()
      await waitFor(() => broker.status().permission?.status === "verified" || undefined)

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
    expect(createAgentInstallations(database.db).list(scope)).toEqual({})
    interrupted.dispose()

    expect(await broker.agentAction({ ...install, tenantId: "tenant-b" })).toEqual({ status: "forbidden" })
    expect(await broker.agentAction(launch)).toEqual({ status: "missing" })
    expect(await Promise.all([broker.agentAction(install), broker.agentAction(install)])).toEqual([ready, ready])
    expect(calls).toEqual(["install:one"])
    expect(callTo(agent, "/api/desktop/runtime/agents/one/manifest")?.headers.get("x-tenant-id")).toBe(scope.tenantId)
    broker.logout()
    broker.dispose()
    database.close()

    const reopened = openDatabase(filename)
    const restored = await open(reopened.db)

    try {
      const catalog = await restored.listWorkbench()
      expect(catalog.status === "ready" && catalog.installed).toEqual(["one"])
      const records = createAgentInstallations(reopened.db)
      expect(records.list({ ...scope, userId: "another" })).toEqual({})
      expect(records.list({ ...scope, tenantId: "another" })).toEqual({})
      const downloads = () => callsTo(agent, "/api/desktop/runtime/agents/one/manifest").length
      const beforeLaunch = downloads()
      expect(restored.status().installed).toEqual([{ id: "one", name: "Analyst" }])
      expect(await restored.agentAction(launch)).toEqual(ready)
      expect(downloads()).toBe(beforeLaunch)
      reopened.db.$client.exec("UPDATE rsm_agent_install SET manifest = NULL")
      expect(restored.status().installed).toEqual([])
      expect(await restored.agentAction(launch)).toEqual(ready)
      expect(downloads()).toBe(beforeLaunch + 1)
      expect(restored.status().installed).toEqual([{ id: "one", name: "Analyst" }])
      manifest.manifest_revision = "rev-2"
      expect(await restored.agentAction(launch)).toEqual({ status: "changed" })
      agent.runtime = () => json({ status: "error", code: "distribution_forbidden" }, 403)
      expect(await restored.agentAction(launch)).toEqual({ status: "forbidden" })
      expect(calls).toEqual(["install:one", "launch:one", "install:one", "launch:one"])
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
    } finally {
      restored.dispose()
      reopened.close()
      await rm(dir, { recursive: true, force: true }).catch(() => undefined)
    }
  })

  test("verifies the account and its tenant over the loopback flow", async () => {
    const { broker, statuses } = brokerOver(agent)

    broker.login()

    const verified = await waitFor(() => {
      const status = broker.status()

      return status.permission?.status === "verified" ? status : undefined
    })

    expect(statuses.map((status) => status.phase)).toContain("authorizing")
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
  })

  test("does nothing at all while the flag is off", async () => {
    process.env.OPENCODE_FLAGS = "all"
    const { broker } = brokerOver(agent)

    expect(broker.status()).toMatchObject({ enabled: false, phase: "signed-out" })
    expect(() => broker.login()).toThrow(RsmBrokerError)
    expect(() => broker.login()).toThrow("disabled")

    await Bun.sleep(20)
    expect(agent.calls).toEqual([])
    expect(agent.browserURLs).toEqual([])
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
          await response.text()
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
    expect(callTo(agent, "/auth/desktop/token")?.body?.code).toBe("code-1")
  })

  test("returns to a clean signed-out state after the browser flow is declined", async () => {
    const { broker } = brokerOver(agent, (url) => {
      agent.browserURLs.push(url)
      const authorize = new URL(url)
      const callback = new URL(authorize.searchParams.get("redirect_uri") ?? "")
      callback.searchParams.set("error", "access_denied")
      callback.searchParams.set("state", authorize.searchParams.get("state") ?? "")

      return fetch(callback).then(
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

  test("reports a restricted session rather than a lost membership when the tenant read is refused", async () => {
    const { broker } = brokerOver(agent)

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
})
