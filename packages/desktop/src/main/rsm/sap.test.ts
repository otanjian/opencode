import { afterAll, expect, test } from "bun:test"
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"
import { Schema } from "effect"
import { RsmSapChanged } from "../../shared/ipc-rpc/events"
import { rsmDefaultOrigin, RsmError } from "../../shared/ipc-rpc/rsm"
import { openDatabase } from "../storage/database"
import { createStateStore } from "../storage/state"
import { createSapMcp } from "./sap"
import { sapSource, type SapFetch } from "./sap-package"

const home = await mkdtemp(path.join(tmpdir(), "rsm sap "))

const root = path.join(home, "rsmCode")

const windows = process.platform === "win32"

const scope = { origin: rsmDefaultOrigin, userId: "test", tenantId: "team" }

const offline = async () => new Response(null, { status: 401 })

const login = { scope, source: sapSource(scope.origin, "native", offline) }

const secret = {
  available: () => true,
  encrypt: (value: string) => Buffer.from(value).toString("base64"),
  decrypt: (value: string) => Buffer.from(value, "base64").toString("utf8"),
}

await Promise.all(
  [
    ...["node", "erpl-adt"].map((name) => path.join(home, ".local/bin", name + (windows ? ".exe" : ""))),
    ...["src/index.mjs", "tools-catalog.json", "node_modules/@modelcontextprotocol/sdk/package.json"].map((file) =>
      path.join(root, "sap-connect/sap-abap", file),
    ),
    ...[windows ? ".venv/Scripts/python.exe" : ".venv/bin/python", "sap_pyrfc_mcp/__main__.py"].map((file) =>
      path.join(root, "sap-connect/sap-pyrfc", file),
    ),
  ].map(async (file) => {
    await mkdir(path.dirname(file), { recursive: true })
    await writeFile(file, "")
  }),
)

afterAll(() => rm(home, { recursive: true, force: true }))

function store() {
  const rows = new Map<string, string>()

  return {
    get: (name: string, key: string) => rows.get(name + "\0" + key) ?? null,
    set: (name: string, key: string, value: string) => rows.set(name + "\0" + key, value),
    flush: () => true,
    home,
    components: path.join(home, "components"),
    secret,
  }
}

function bridge(values: Parameters<typeof createSapMcp>[0] = store(), request: SapFetch = offline) {
  const sap = createSapMcp(values)
  sap.connect({ scope, source: sapSource(scope.origin, "native", request) })

  return { sap, key: sap.status().scope }
}

test.each([true, false])(
  "legacy enabled=%s never opts a user into startup, download or secret access",
  async (enabled) => {
    const values = store()

    const previous = JSON.stringify({
      enabled,
      root,
      abapPort: 9123,
      user: "admin",
      agents: ["custom"],
      passwordCipher: "safe:old",
    })

    values.set("rsm-sap", "config", previous)
    let reads = 0

    const { sap, key } = bridge(
      {
        ...values,
        secret: {
          ...secret,
          decrypt: () => {
            reads++

            return "secret"
          },
        },
      },
      async () => {
        reads++

        return offline()
      },
    )

    expect(sap.status()).toMatchObject({
      legacy: true,
      component: "none",
      settings: { enabled: false },
    })
    const imported = await sap.control("import", key)
    expect(imported).toMatchObject({
      legacy: false,
      component: "local",
      settings: {
        enabled: false,
        agents: ["custom"],
        configured: true,
      },
    })
    expect(imported.servers[0].connection).toMatchObject({ user: "admin", hasPassword: true })
    expect(JSON.parse(values.get("rsm-sap", key)!)).toMatchObject({ root, abapPort: 9123 })
    expect(JSON.stringify(imported)).not.toContain(root)
    expect(JSON.stringify(imported)).not.toContain("127.0.0.1")
    const status = await sap.write({ enabled: true, host: "sap.local" }, key)
    expect(status.servers.map((server) => server.status)).toEqual(["stopped", "stopped"])
    expect(status.restartRequired).toBe(false)
    expect(JSON.stringify(Schema.encodeSync(RsmSapChanged)(new RsmSapChanged({ status })))).not.toContain("safe:")
    expect(values.get("rsm-sap", key)).toContain("safe:old")
    expect(values.get("rsm-sap", "config")).toBe(previous)
    sap.connect({ ...login, scope: { ...scope, userId: "other" } })
    expect(sap.status().legacy).toBe(false)
    expect(sap.status().servers[0].connection).toMatchObject({ user: "", hasPassword: false })
    expect(sap.matches("custom")).toBe(false)
    await expect(sap.write({ user: "wrong" }, key)).rejects.toMatchObject({ code: "sap-unavailable" })
    expect(reads).toBe(0)
    await sap.dispose()
  },
)

test.each([" secret ", "  ", "\tsecret\n"])(
  "secret %j survives a save and can be cleared without revealing it",
  async (password) => {
    const values = store()
    const { sap, key } = bridge(values)
    await sap.write({ password }, key)
    const next = await sap.write({ language: "ZH" }, key)
    expect(next.servers[0].connection?.hasPassword).toBe(true)
    expect(next.servers[0].connection).not.toHaveProperty("passwordCipher")
    expect(JSON.parse(values.get("rsm-sap", key)!).passwordCipher).toBe("safe:" + secret.encrypt(password))
    expect((await sap.write({ password: "" }, key)).servers[0].connection?.hasPassword).toBe(false)
  },
)

const abap = {
  gateway: "abap",
  address: "https://abap.example:44300",
  user: "dev",
  password: " original ",
  client: "100",
  sysnr: "00",
  language: "ZH",
  verifySSL: true,
} as const

test("saving one gateway preserves the other legacy connection and its keychain entry across accounts", async () => {
  const values = store()
  const { sap, key } = bridge(values)
  await sap.write({ root, host: "old.example", user: "legacy", port: 44500, client: "200", password: "previous" }, key)
  const status = await sap.write({ connection: abap }, key)
  expect(status.servers[0].connection).toMatchObject({ address: abap.address, user: "dev", hasPassword: true })
  expect(status.servers[1].connection).toMatchObject({ address: "old.example", user: "legacy", hasPassword: true })
  const pyrfc = { ...abap, gateway: "pyrfc", address: "erp.example", sysnr: "02", password: " second " } as const
  await sap.write({ connection: pyrfc }, key)
  await sap.write({ connection: { ...abap, password: undefined, language: "DE" } }, key)
  await sap.write({ enabled: false }, key)
  sap.connect({ ...login, scope: { ...scope, tenantId: "other" } })
  expect(sap.status().servers.every((s) => !s.connection?.hasPassword)).toBe(true)
  await expect(sap.test(abap, key)).rejects.toMatchObject({ code: "sap-unavailable" })
  sap.connect(login)
  const restored = sap.status()
  expect(restored.servers[0].connection).toMatchObject({ user: "dev", language: "DE", hasPassword: true })
  expect(restored.servers[1].connection).toMatchObject({ address: "erp.example", sysnr: "02", hasPassword: true })
  const storage = values.get("rsm-sap", key)!
  const saved = JSON.parse(storage)
  expect(saved.connections.abap.passwordCipher).toBe("safe:" + secret.encrypt(abap.password))
  expect(saved.connections.pyrfc).toMatchObject({
    port: 44302,
    passwordCipher: "safe:" + secret.encrypt(pyrfc.password),
  })
  expect(saved.passwordCipher).toBe("safe:" + secret.encrypt("previous"))
  const event = JSON.stringify(Schema.encodeSync(RsmSapChanged)(new RsmSapChanged({ status: restored })))
  expect(event).not.toContain("safe:")

  for (const password of [abap.password, pyrfc.password]) {
    expect(event).not.toContain(password)
    expect(storage).not.toContain(password)
  }

  await sap.dispose()
})

test("malformed destinations and account changes cannot reuse a password or read the keychain", async () => {
  const values = store()
  let reads = 0
  const { sap, key } = bridge({ ...values, secret: { ...secret, decrypt: () => String(++reads) } })
  await sap.write({ root }, key)
  await sap.write({ connection: abap }, key)
  const before = values.get("rsm-sap", key)

  for (const change of [
    { user: "other" },
    { client: "300" },
    { address: "http://abap.example:44300" },
    { address: "https://other" },
    { verifySSL: false },
    { address: "https://abap.example:44301" },
    { address: "https://user:pass@abap.example", password: "p" },
    { address: "https://abap.example/path", password: "p" },
    { client: "1", password: "p" },
    { gateway: "pyrfc", address: "https://example", password: "p" },
    { gateway: "pyrfc", address: "example", sysnr: "01x", password: "p" },
  ] as const) {
    const connection = { ...abap, password: undefined, ...change }
    await expect(sap.test(connection, key)).rejects.toMatchObject({ code: "sap-invalid" })
    await expect(sap.write({ connection }, key)).rejects.toMatchObject({ code: "sap-invalid" })
  }

  expect(values.get("rsm-sap", key)).toBe(before)
  expect(reads).toBe(0)
  await sap.dispose()
})

test("an ADT test authenticates a draft without saving, starting a gateway, or following a login redirect", async () => {
  const values = store()
  const { sap, key } = bridge(values)
  await sap.write({ root }, key)
  const before = values.get("rsm-sap", key)
  const requests: string[] = []

  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch(request) {
      const url = new URL(request.url)
      requests.push(url.pathname + url.search)

      if (request.headers.get("authorization") !== "Basic " + Buffer.from("dev: original ").toString("base64"))
        return new Response(null, { status: 401 })

      if (url.searchParams.get("sap-client") === "201") return Response.redirect(url.origin + "/login")

      if (url.searchParams.get("sap-client") === "202")
        return new Response("login", { headers: { "content-type": "text/html" } })

      return new Response("<graph/>", {
        headers: { "content-type": "application/vnd.sap.adt.compatibility.graph+xml" },
      })
    },
  })

  try {
    const draft = { ...abap, address: server.url.origin }
    expect(await sap.test(draft, key)).toBe("adt")
    expect(requests).toEqual(["/sap/bc/adt/compatibility/graph?sap-client=100&sap-language=ZH"])
    expect(await sap.test({ ...draft, password: "bad" }, key)).toBe("failed")
    expect(await sap.test({ ...draft, client: "201" }, key)).toBe("failed")
    expect(await sap.test({ ...draft, client: "202" }, key)).toBe("failed")
    expect(requests).toHaveLength(4)
    expect(values.get("rsm-sap", key)).toBe(before)
    expect(sap.status().servers.every((server) => server.status === "stopped")).toBe(true)
    await sap.write({ connection: draft }, key)
    expect(await sap.test({ ...draft, password: undefined }, key)).toBe("adt")
  } finally {
    server.stop(true)
    await sap.dispose()
  }
})

test("checking a saved SAP connection leaves its cipher intact when the keychain is locked", async () => {
  const values = store()

  const { sap, key } = bridge({
    ...values,
    secret: {
      ...secret,
      decrypt() {
        throw new Error("locked")
      },
    },
  })

  await sap.write({ root }, key)
  await sap.write({ connection: abap }, key)
  const before = values.get("rsm-sap", key)
  await expect(sap.test({ ...abap, password: undefined }, key)).rejects.toMatchObject({
    code: "sap-secure-storage-unavailable",
  })
  expect(values.get("rsm-sap", key)).toBe(before)
  await sap.dispose()
})

test("signing out cancels a pending SAP connection check", async () => {
  const started = Promise.withResolvers<void>()
  const pending = Promise.withResolvers<Response>()

  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch() {
      started.resolve()

      return pending.promise
    },
  })

  const { sap, key } = bridge()

  try {
    await sap.write({ root }, key)
    const result = sap.test({ ...abap, address: server.url.origin }, key)
    await started.promise
    sap.connect()
    expect(await result).toBe("timeout")
    expect(sap.status().scope).toBe("")
  } finally {
    pending.resolve(new Response())
    await server.stop(true)
    await sap.dispose()
  }
})

test.each([undefined, { ...secret, available: () => false }])(
  "no fallback or data loss without OS secret storage %j",
  async (unavailable) => {
    const values = store()
    const first = bridge(values)
    await first.sap.write({ password: "previous" }, first.key)
    const before = values.get("rsm-sap", first.key)
    const { sap, key } = bridge({ ...values, secret: unavailable })
    const result = await sap.write({ password: "replacement" }, key).catch((error) => error)
    expect(Schema.decodeUnknownSync(RsmError)({ code: result.code, message: result.message }).code).toBe(
      "sap-secure-storage-unavailable",
    )
    expect(values.get("rsm-sap", key)).toBe(before)
  },
)

test("legacy base64 is preserved but never treated as a safe password", async () => {
  const values = store()
  values.set("rsm-sap", "config", JSON.stringify({ passwordCipher: "plain:b2xk" }))
  const { sap, key } = bridge(values)
  await sap.control("import", key)
  expect((await sap.write({ host: "sap.example" }, key)).servers[0].connection?.hasPassword).toBe(false)
  expect(values.get("rsm-sap", key)).toContain("plain:b2xk")
})

test.each([{ root: path.join(home, "missing") }, { abapPort: 0 }, { pyrfcPort: 65536 }, { abapPort: 8200 }])(
  "invalid settings %j never replace the previous connection",
  async (update) => {
    const { sap, key } = bridge()
    const previous = sap.status()
    await expect(sap.write(update, key)).rejects.toMatchObject({ code: "sap-invalid" })
    expect(sap.status()).toEqual(previous)
  },
)

test("only builtin IDs, nonempty tenant suffixes and exact configured IDs enable SAP", async () => {
  const { sap, key } = bridge()
  await sap.write({ agents: ["custom"] }, key)

  for (const id of [
    "sap-assistant",
    "sap-workbench",
    "sap-assistant-test15",
    "sap-workbench-a-b",
    "qirui-sap-assistant",
    "custom",
  ])
    expect(sap.matches(id)).toBe(true)

  for (const id of [
    "not-sap-assistant",
    "sap-assistant-",
    "sap-workbench/other",
    "SAP智能普通助手",
    "智能普通助手",
    "sap",
    "custom-suffix",
    "agent-with-sap-tool",
  ])
    expect(sap.installFor(id)).toBeUndefined()
  sap.connect()
  expect(sap.installFor("sap-assistant")).toBeUndefined()
})

test.each(["logout", "switch", "stop"])(
  "parallel installs coalesce and ignore a late response after %s",
  async (action) => {
    const started = Promise.withResolvers<AbortSignal>()
    const request = Promise.withResolvers<Response>()
    let hits = 0

    const { sap, key } = bridge(store(), async (_, init) => {
      hits++
      started.resolve(init.signal!)

      return request.promise
    })

    const first = sap.installFor("sap-assistant")
    const second = sap.installFor("sap-workbench")
    const signal = await started.promise
    expect(sap.status().operation).toBe("retry")

    const stopping =
      action === "stop"
        ? sap.control("stop", key)
        : sap.connect(action === "switch" ? { ...login, scope: { ...scope, tenantId: "other" } } : undefined)

    expect(signal.aborted).toBe(true)
    request.resolve(new Response("invalid"))
    await Promise.all([first, second, stopping])
    expect(hits).toBe(1)
    expect(sap.status().component).toBe("none")
    expect(sap.status().operation).toBeUndefined()
    expect(sap.status().issue).toBeUndefined()
    expect(sap.status().servers.map((item) => item.status)).toEqual(["stopped", "stopped"])
  },
)

test("lost login never discards settings and a new session can retry just the component", async () => {
  const values = store()
  const { sap, key } = bridge(values)
  await sap.write({ user: "saved" }, key)
  expect((await sap.control("install", key)).issue).toBe("expired")
  sap.connect()
  sap.connect({ ...login, source: sapSource(scope.origin, "another", async () => new Response(null, { status: 403 })) })
  expect((await sap.control("retry", key)).issue).toBe("denied")
  expect(sap.status().servers[0].connection?.user).toBe("saved")
})

test("a failed SQLite flush leaves the previous connection in memory and on disk", async () => {
  const db = openDatabase(path.join(home, "readonly.sqlite"))
  const state = createStateStore(db.db, { onError: () => {} })
  const { sap, key } = bridge({ ...store(), get: state.get, set: state.set, flush: state.flush })

  try {
    await sap.write({ user: "saved" }, key)
    db.db.$client.exec("PRAGMA query_only=ON")
    await expect(sap.write({ user: "unsaved" }, key)).rejects.toMatchObject({ code: "sap-unavailable" })
    expect(sap.status().servers[0].connection?.user).toBe("saved")
    db.db.$client.exec("PRAGMA query_only=OFF")
    expect(state.flush()).toBe(true)
    expect(JSON.parse(state.get("rsm-sap", key)!).user).toBe("saved")
  } finally {
    db.db.$client.exec("PRAGMA query_only=OFF")
    await sap.dispose()
    state.close()
    db.close()
  }
})

function external(name: string) {
  const calls: string[] = []

  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    async fetch(req) {
      if (req.method === "DELETE") return new Response(null, { status: 204 })
      const body = await req.json()
      calls.push(body.method)

      if (body.method === "notifications/initialized") return new Response(null, { status: 202 })

      const result =
        body.method === "initialize"
          ? { protocolVersion: "2025-03-26", serverInfo: { name } }
          : { tools: ["sap_connect", "healthcheck", "adt_read", "run_query"].map((name) => ({ name })) }

      return Response.json({ jsonrpc: "2.0", id: body.id, result }, { headers: { "mcp-session-id": "session" } })
    },
  })

  return { calls, server }
}

test("only verified and accepted gateways reach the right tenant, detaching never kills the listener or deletes a checkout", async () => {
  let decryptions = 0

  const { sap, key } = bridge({
    ...store(),
    secret: {
      ...secret,
      decrypt: () => {
        decryptions++

        return "unused"
      },
    },
  })

  const abap = external("sap-abap")
  const unrelated = external("another")
  const pyrfc = external("sap-pyrfc-mcp")
  const manifest = (agent_id: string, tenant_id = "team") => ({ agent_id, tenant_id, name: "SAP智能普通助手" })
  const agent = manifest("sap-assistant-team")

  try {
    await sap.write({ root, abapPort: abap.server.port, pyrfcPort: unrelated.server.port, password: "unused" }, key)
    expect(abap.calls).toHaveLength(0)
    expect(sap.servers(agent)).toBeUndefined()
    const initial = await sap.control("start", key)
    expect(initial.servers.map((item) => item.status)).toEqual(["detected", "failed"])
    expect(initial.servers[1].issue).toBe("port")
    expect(unrelated.calls).toEqual(["initialize"])
    expect(sap.servers(agent)).toBeUndefined()
    await sap.control("external", key, "abap")
    expect(Object.keys(sap.servers(agent)!)).toEqual(["sap-abap"])
    expect(sap.servers(manifest("same-name"))).toBeUndefined()
    expect(sap.servers(manifest("sap-workbench", "another"))).toBeUndefined()
    const before = abap.calls.length
    expect((await sap.write({ pyrfcPort: pyrfc.server.port }, key)).restartRequired).toBe(true)
    await sap.installFor("sap-workbench")
    expect(abap.calls).toHaveLength(before)
    expect(sap.status().servers[1].status).toBe("detected")
    await sap.control("external", key, "pyrfc")
    expect(Object.keys(sap.servers(agent)!)).toEqual(["sap-abap", "sap-pyrfc"])
    await sap.control("stop", key, "abap")
    expect(Object.keys(sap.servers(agent)!)).toEqual(["sap-pyrfc"])
    await sap.control("uninstall", key)
    expect(sap.servers(agent)).toBeUndefined()
    expect(sap.status().component).toBe("none")
    expect(await Bun.file(path.join(root, "sap-connect/sap-abap/src/index.mjs")).exists()).toBe(true)
    expect((await fetch(abap.server.url, { method: "DELETE" })).status).toBe(204)
    expect(decryptions).toBe(0)
  } finally {
    await sap.dispose()
    await Promise.all([abap, pyrfc, unrelated].map((item) => item.server.stop(true)))
  }
})
