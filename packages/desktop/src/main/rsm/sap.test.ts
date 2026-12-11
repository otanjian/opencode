import { afterAll, expect, test } from "bun:test"
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises"
import { createServer, type AddressInfo } from "node:net"
import { tmpdir } from "node:os"
import path from "node:path"
import { Schema } from "effect"
import { RsmSapChanged } from "../../shared/ipc-rpc/events"
import { RsmError } from "../../shared/ipc-rpc/rsm"
import type { RuntimeManifest } from "./client"
import { createSapMcp, SapError } from "./sap"
import { sapDependencyCommand } from "./sap-command"

const secret = {
  available: () => true,
  encrypt: (value: string) => Buffer.from(value, "utf8").toString("base64"),
  decrypt: (value: string) => Buffer.from(value, "base64").toString("utf8"),
}

const store = () => {
  const rows = new Map<string, string>()

  return {
    rows,
    get: (name: string, key: string) => rows.get(`${name}\0${key}`) ?? null,
    set: (name: string, key: string, value: string) => rows.set(`${name}\0${key}`, value),
    flush: () => {},
  }
}

// SAFETY: the bridge reads only these two fields to decide which agent receives the gateways.
const manifest = (agent_id: string, name: string) => ({ agent_id, name }) as RuntimeManifest

const bridge = (values: ReturnType<typeof store>) =>
  createSapMcp({ get: values.get, set: values.set, flush: values.flush, home, secret })

const workspace = await mkdtemp(path.join(tmpdir(), "rsm-sap-"))

const home = path.join(workspace, "home")

const root = path.join(workspace, "rsmCode")

await mkdir(home, { recursive: true })

for (const service of ["sap-abap", "sap-pyrfc"]) {
  await mkdir(path.join(root, "sap-connect", service), { recursive: true })
  await writeFile(path.join(root, "sap-connect", service, "start.sh"), "")
}

afterAll(() => rm(workspace, { recursive: true, force: true }))

test("an unconfigured checkout reports why nothing starts", async () => {
  const values = store()
  const sap = bridge(values)
  const status = sap.status()

  expect(status.settings.enabled).toBe(true)
  expect(status.settings.configured).toBe(false)
  expect(status.settings.root).toBe(path.join(home, "rsmCode"))
  expect(status.servers.map((server) => server.status)).toEqual(["stopped", "stopped"])
  expect(sap.servers(manifest("sap-assistant", "SAP智能普通助手"))).toBeUndefined()
})

test("a status without a detail crosses the IPC schema that carries it to every window", () => {
  const status = bridge(store()).status()

  // An idle gateway has no detail to report; encoding it as `undefined` failed the event and RPC schemas, so the
  // renderer never learned the SAP state at all.
  expect(status.servers[0]).not.toHaveProperty("detail")
  expect(Schema.encodeSync(RsmSapChanged)(new RsmSapChanged({ status }))).toBeDefined()
})

test("only the matching agent receives the two gateways", async () => {
  const values = store()
  const sap = bridge(values)

  await sap.write({ root, enabled: true, abapPort: 9001, pyrfcPort: 9002 }, { restart: false })

  expect(sap.status().settings.configured).toBe(true)
  expect(sap.status().servers.map((server) => server.url)).toEqual([
    "http://127.0.0.1:9001/mcp",
    "http://127.0.0.1:9002/mcp",
  ])

  const servers = sap.servers(manifest("sap-assistant", "SAP智能普通助手"))

  expect(servers).toEqual({
    "sap-abap": { type: "remote", url: "http://127.0.0.1:9001/mcp", codemode: false },
    "sap-pyrfc": { type: "remote", url: "http://127.0.0.1:9002/mcp", codemode: false },
  })
  expect(sap.servers(manifest("finance-assistant", "经营分析参谋"))).toBeUndefined()
  expect(sap.servers(manifest("sap-assistant", "SAP 智能普通助手"))).toBeDefined()
})

test("the password is stored encrypted and never returned", async () => {
  const values = store()
  const sap = bridge(values)

  await sap.write({ root, password: "s3cret" }, { restart: false })

  const stored = [...values.rows.values()].join("\n")

  expect(stored).toContain("safe:")
  expect(stored).not.toContain("s3cret")
  expect(sap.status().settings.hasPassword).toBe(true)

  await sap.write({ password: "" }, { restart: false })

  expect(sap.status().settings.hasPassword).toBe(false)
})

test("an invalid checkout is refused instead of saved", async () => {
  const values = store()
  const sap = bridge(values)

  const failure = await sap.write({ root: path.join(workspace, "missing"), enabled: true }).catch((error) => error)

  expect(failure).toBeInstanceOf(SapError)

  if (!(failure instanceof SapError)) throw new Error("expected a SAP settings failure")

  expect(failure.code).toBe("sap-invalid")
  expect(sap.status().settings.root).toBe(path.join(home, "rsmCode"))
})

const freePort = () =>
  new Promise<number>((resolve) => {
    const server = createServer()
    server.listen(0, "127.0.0.1", () => {
      // SAFETY: this is a TCP server, so a bound address is an AddressInfo, never a pipe name.
      const port = (server.address() as AddressInfo).port
      server.close(() => resolve(port))
    })
  })

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

test.skipIf(process.platform === "win32")("starts both gateways and reports them once their ports answer", async () => {
  const values = store()
  const fake = await mkdtemp(path.join(tmpdir(), "rsm-sap-live-"))

  const script =
    '#!/usr/bin/env bash\nexec node -e \'require("node:http").createServer((q, s) => s.end("ok")).listen(Number(process.env.MCP_PORT), "127.0.0.1")\'\n'

  for (const service of ["sap-abap", "sap-pyrfc"]) {
    await mkdir(path.join(fake, "sap-connect", service), { recursive: true })
    await writeFile(path.join(fake, "sap-connect", service, "start.sh"), script)
  }

  // The supervisor installs the Node gateway's dependencies before its first start; this checkout already has them.
  await mkdir(path.join(fake, "sap-connect", "sap-abap", "node_modules", "@modelcontextprotocol"), { recursive: true })

  const sap = createSapMcp({ get: values.get, set: values.set, flush: values.flush, home, secret })
  const [abapPort, pyrfcPort] = [await freePort(), await freePort()]

  await sap.write({ root: fake, enabled: true, abapPort, pyrfcPort }, { restart: false })
  await sap.start()

  for (let attempt = 0; attempt < 50 && sap.status().servers.some((item) => item.status !== "running"); attempt++)
    await sleep(100)

  expect(sap.status().servers.map((server) => server.status)).toEqual(["running", "running"])
  expect(sap.servers(manifest("sap-assistant", "SAP智能普通助手"))).toBeDefined()

  sap.dispose()
  await sleep(200)
  await rm(fake, { recursive: true, force: true })
})

test.each([" secret ", "  ", "\tsecret\n"])("preserves the exact SAP password %j", async (password) => {
  const values = store()
  const encrypted: string[] = []

  const sap = createSapMcp({
    get: values.get,
    set: values.set,
    flush: values.flush,
    home,
    secret: {
      ...secret,
      encrypt: (value) => {
        encrypted.push(value)

        return secret.encrypt(value)
      },
    },
  })

  await sap.write({ enabled: false, password }, { restart: false })
  expect(encrypted).toEqual([password])
  expect(sap.status().settings.hasPassword).toBe(true)
})

test.each([undefined, { ...secret, available: () => false }])(
  "refuses to save credentials without OS encryption (%j)",
  async (unavailable) => {
    const values = store()
    await bridge(values).write({ enabled: false, password: "previous" }, { restart: false })
    const before = [...values.rows.entries()]
    const sap = createSapMcp({ get: values.get, set: values.set, flush: values.flush, home, secret: unavailable })

    const result = await sap.write({ password: "replacement" }, { restart: false }).catch((error) => error)
    expect(result).toBeInstanceOf(SapError)

    if (!(result instanceof SapError)) throw new Error("expected credential persistence refusal")
    expect(result.code).toBe("sap-secure-storage-unavailable")
    expect(Schema.decodeUnknownSync(RsmError)({ code: result.code, message: result.message }).code).toBe(result.code)
    expect([...values.rows.entries()]).toEqual(before)
  },
)

test("rejects old Base64 credentials without changing them during unrelated settings saves", async () => {
  const values = store()
  values.set(
    "rsm-sap",
    "config",
    JSON.stringify({ enabled: false, passwordCipher: "plain:" + Buffer.from("old-password").toString("base64") }),
  )
  const sap = bridge(values)

  expect(sap.status().settings.hasPassword).toBe(false)
  await sap.write({ host: "sap.example" }, { restart: false })
  expect(JSON.parse(values.get("rsm-sap", "config") ?? "{}").passwordCipher).toBe(
    "plain:" + Buffer.from("old-password").toString("base64"),
  )
  expect(sap.status().settings.hasPassword).toBe(false)
})

test.each([
  {
    platform: "win32",
    systemRoot: "C:\\Windows",
    file: "C:\\Windows\\System32\\cmd.exe",
    args: ["/d", "/s", "/c", "npm.cmd install --no-audit --no-fund"],
  },
  {
    platform: "win32",
    systemRoot: "D:\\Windows",
    file: "D:\\Windows\\System32\\cmd.exe",
    args: ["/d", "/s", "/c", "npm.cmd install --no-audit --no-fund"],
  },
  {
    platform: "win32",
    systemRoot: undefined,
    file: "C:\\Windows\\System32\\cmd.exe",
    args: ["/d", "/s", "/c", "npm.cmd install --no-audit --no-fund"],
  },
  { platform: "darwin", systemRoot: undefined, file: "npm", args: ["install", "--no-audit", "--no-fund"] },
  { platform: "linux", systemRoot: undefined, file: "npm", args: ["install", "--no-audit", "--no-fund"] },
] as const)(
  "installs dependencies through the native command on $platform ($systemRoot)",
  ({ platform, systemRoot, file, args }) => {
    expect(sapDependencyCommand({ platform, systemRoot })).toEqual({ file, args })
  },
)
