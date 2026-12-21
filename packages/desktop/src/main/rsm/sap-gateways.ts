import { Option, Schema } from "effect"
import { execFile, spawn, type ChildProcess } from "node:child_process"
import { existsSync } from "node:fs"
import { connect } from "node:net"
import path from "node:path"
import { scheduler } from "node:timers/promises"
import type { RsmSapServer, RsmSapResult } from "../../shared/ipc-rpc/rsm"
import { type SapProfile, testAdt } from "./sap-connection"
import { binaries, SapFailure } from "./sap-package"

type ID = RsmSapServer["id"]

type Gateway = RsmSapServer & { url: string; child?: ChildProcess; timer?: NodeJS.Timeout }

type Connection = {
  root: string
  abapPort: number
  pyrfcPort: number
  credentials: (id: ID) => { profile: SapProfile; password: string }
}

const windows = process.platform === "win32"

const init = Schema.decodeUnknownOption(
  Schema.Struct({
    result: Schema.Struct({ serverInfo: Schema.Struct({ name: Schema.String }), protocolVersion: Schema.String }),
  }),
)

const tools = Schema.decodeUnknownOption(
  Schema.Struct({
    result: Schema.Struct({ tools: Schema.Array(Schema.Struct({ name: Schema.String })) }),
  }),
)

function executable(name: string, home: string) {
  const file = windows ? name + ".exe" : name

  const folders = [
    ...(process.env.PATH ?? "").split(path.delimiter),
    path.join(home, ".local", "bin"),
    ...(windows
      ? [
          path.join(home, "AppData", "Roaming", "Python", "Python312", "Scripts"),
          path.join(home, "AppData", "Local", "Programs", "Python", "Python312", "Scripts"),
        ]
      : ["/opt/homebrew/bin", "/usr/local/bin"]),
  ]

  return folders
    .values()
    .filter((dir) => path.isAbsolute(dir))
    .map((dir) => path.join(dir, file))
    .find((item) => existsSync(item))
}

export function localBinaries(root: string, home: string) {
  if (!path.isAbsolute(root)) return
  const abap = path.join(root, "sap-connect", "sap-abap")
  const pyrfc = path.join(root, "sap-connect", "sap-pyrfc")
  const python = path.join(pyrfc, ".venv", windows ? "Scripts/python.exe" : "bin/python")
  const node = executable("node", home)
  const erpl = executable("erpl-adt", home)

  if (
    node &&
    erpl &&
    [
      python,
      path.join(abap, "src/index.mjs"),
      path.join(abap, "tools-catalog.json"),
      path.join(abap, "node_modules/@modelcontextprotocol/sdk/package.json"),
      path.join(pyrfc, "sap_pyrfc_mcp/__main__.py"),
    ].every((file) => existsSync(file))
  )
    return { node, erpl, python }
}

function listening(port: number) {
  return new Promise<boolean>((resolve) => {
    const socket = connect({ host: "127.0.0.1", port })

    const done = (open: boolean) => {
      socket.destroy()
      resolve(open)
    }

    socket.setTimeout(400, () => done(false))
    socket.once("connect", () => done(true))
    socket.once("error", () => done(false))
  })
}

// Both SAP gateways support JSON responses. Never run a business tool during a readiness check.
async function handshake(gateway: Gateway, signal: AbortSignal) {
  const headers = new Headers({ "Content-Type": "application/json", Accept: "application/json, text/event-stream" })

  const params = {
    protocolVersion: "2025-03-26",
    capabilities: {},
    clientInfo: { name: "RDAI", version: "1" },
  }

  const request = (body?: { method: string; id?: number; params?: typeof params }) =>
    fetch(gateway.url, {
      method: body ? "POST" : "DELETE",
      headers,
      body: body && JSON.stringify({ jsonrpc: "2.0", ...body }),
      redirect: "error",
      signal,
    })

  const response = await request({ id: 1, method: "initialize", params })

  if (!response.ok) return false
  const session = response.headers.get("mcp-session-id")

  if (session) headers.set("mcp-session-id", session)

  try {
    const hello = Option.getOrUndefined(init(await response.json()))

    if (hello?.result.serverInfo.name !== (gateway.id === "abap" ? "sap-abap" : "sap-pyrfc-mcp")) return false
    headers.set("mcp-protocol-version", hello.result.protocolVersion)
    const ready = await request({ method: "notifications/initialized" })

    if (!ready.ok) return false
    const list = await request({ id: 2, method: "tools/list" })

    if (!list.ok) return false
    const names = Option.getOrUndefined(tools(await list.json()))?.result.tools.map((item) => item.name)

    return (
      !!names?.includes("sap_connect") &&
      names.includes("healthcheck") &&
      (gateway.id === "abap" ? names.some((name) => name.startsWith("adt_")) : names.includes("run_query"))
    )
  } finally {
    if (session) await request().catch(() => undefined)
  }
}

function verify(gateway: Gateway, signal: AbortSignal) {
  return handshake(gateway, AbortSignal.any([signal, AbortSignal.timeout(4000)])).catch(() => false)
}

function environment(root: string, config: SapProfile, password: string, managedPython: boolean) {
  const site = path.join(root, "site")

  const env: NodeJS.ProcessEnv = {
    ...Object.fromEntries(
      Object.entries(process.env).filter(([key]) =>
        /^(PATH|HOME|USERPROFILE|LOCALAPPDATA|APPDATA|TEMP|TMP|TMPDIR|SYSTEMROOT|WINDIR|LANG|LANGUAGE|LC_ALL|SAPNWRFC_HOME|LD_LIBRARY_PATH|DYLD_LIBRARY_PATH)$/i.test(
          key,
        ),
      ),
    ),
    DATAZOO_DISABLE_TELEMETRY: "1",
    NO_PROXY: "localhost,127.0.0.1,::1",
    no_proxy: "localhost,127.0.0.1,::1",
    SAP_HOST: config.host,
    SAP_ASHOST: config.host,
    SAP_PORT: String(config.port),
    SAP_SYSNR: config.sysnr,
    SAP_URL: config.host ? (config.https ? "https://" : "http://") + config.host + ":" + config.port : "",
    SAP_CLIENT: config.client,
    SAP_USER: config.user,
    SAP_PASSWORD: password,
    SAP_HTTPS: config.https ? "1" : "0",
    SAP_INSECURE: config.insecure ? "1" : "0",
    SAP_TLS_VERIFY: config.insecure ? "false" : "true",
    SAP_LANGUAGE: config.language,
    SAP_BACKEND: "auto",
    ...(managedPython && {
      PYTHONHOME: path.join(root, "py"),
      PYTHONPATH: windows
        ? [site, path.join(site, "win32"), path.join(site, "win32/lib"), path.join(site, "pywin32_system32")].join(
            path.delimiter,
          )
        : site,
    }),
  }

  return env
}

const ping = `from sap_pyrfc_mcp.connection import resolve_backend, sap_connection
backend = resolve_backend("pyrfc")
if backend == "pyrfc":
    with sap_connection() as connection:
        connection.call("RFC_PING")
print(backend)`

export async function testGateway(
  id: ID,
  profile: SapProfile,
  password: string,
  entry: { root: string; component: string; files?: ReturnType<typeof binaries> },
  signal: AbortSignal,
): Promise<RsmSapResult> {
  if (id === "abap") return testAdt(profile, password, signal)
  const files = entry.files

  if (!files) return "failed"

  const backend = await new Promise<string>((resolve) => {
    execFile(
      files.python,
      ["-s", "-B", "-c", ping],
      {
        cwd: path.join(entry.root, "sap-connect", "sap-pyrfc"),
        env: environment(entry.root, profile, password, entry.component === "managed"),
        maxBuffer: 8192,
        windowsHide: true,
        signal,
      },
      (error, output) => resolve(error ? "failed" : output.trim()),
    )
  })

  if (signal.aborted) return "timeout"

  if (backend === "adt") return testAdt(profile, password, signal)

  return backend === "pyrfc" ? "pyrfc" : "failed"
}

function launch(id: ID, port: number, config: Connection, files: ReturnType<typeof binaries>, managed: boolean) {
  const cwd = path.join(config.root, "sap-connect", "sap-" + id)
  const credentials = config.credentials(id)

  const env = {
    ...environment(config.root, credentials.profile, credentials.password, managed && id === "pyrfc"),
    MCP_HOST: "127.0.0.1",
    MCP_PORT: String(port),
    MCP_PATH: "/mcp",
    MCP_TRANSPORT: "streamable-http",
    MAX_CONNECTIONS: "20",
    IDLE_TTL_MS: "1800000",
    ERPL_ADT: files.erpl,
  }

  const options = { cwd, env, stdio: "ignore", windowsHide: true } as const

  return id === "abap"
    ? spawn(files.node, [path.join(cwd, "src", "index.mjs")], options)
    : spawn(files.python, ["-s", "-B", "-m", "sap_pyrfc_mcp"], options)
}

export function createGateways(changed: () => void) {
  const active = new Map<ID, Gateway>()
  const ids = ["abap", "pyrfc"] as const
  const address = (port: number) => "http://127.0.0.1:" + port + "/mcp"
  const selected = (id?: ID) => (id ? [id] : ids)
  const usable = (item: RsmSapServer) => item.status === "running" || item.status === "external"

  function view(config: Pick<Connection, "abapPort" | "pyrfcPort">): Gateway[] {
    return ids.map((id) => {
      const item = active.get(id)

      if (!item) return { id, status: "stopped", url: address(id === "abap" ? config.abapPort : config.pyrfcPort) }

      return { id, url: item.url, status: item.status, ...(item.issue && { issue: item.issue }) }
    })
  }

  function close(item: Gateway) {
    clearInterval(item.timer)
    const child = item.child

    if (!child || child.exitCode !== null || child.signalCode !== null) return Promise.resolve()

    return new Promise<void>((resolve) => {
      const timer = setTimeout(() => {
        if (child.exitCode === null && child.signalCode === null) child.kill("SIGKILL")
        resolve()
      }, 2500)

      child.once("exit", () => {
        clearTimeout(timer)
        resolve()
      })
      child.kill("SIGTERM")
    })
  }

  async function stop(id?: ID) {
    const closing = selected(id).map((key) => {
      const item = active.get(key)
      active.delete(key)

      if (item) return close(item)
    })

    changed()
    await Promise.all(closing)
  }

  async function start(
    id: ID,
    config: Connection,
    files: ReturnType<typeof binaries>,
    managed: boolean,
    accept: boolean,
    signal: AbortSignal,
  ) {
    const previous = active.get(id)

    if (previous && usable(previous)) return
    const port = id === "abap" ? config.abapPort : config.pyrfcPort
    const item: Gateway = { id, url: address(port), status: "starting" }
    active.set(id, item)
    changed()
    const current = () => active.get(id) === item

    const fail = (issue: "port" | "gateway" | "dependency" | "credentials") => {
      if (!current()) return
      active.set(id, { id, url: item.url, status: "failed", issue })
      void close(item)
      changed()
    }

    const ready = (status: "running" | "external" | "detected") => {
      if (!current() || signal.aborted) return
      const next: Gateway = { ...item, status }
      active.set(id, next)

      if (usable(next))
        next.timer = setInterval(() => {
          void verify(next, AbortSignal.timeout(4000)).then((ok) => {
            if (ok || active.get(id) !== next) return
            active.set(id, { id, url: item.url, status: "failed", issue: "gateway" })
            void close(next)
            changed()
          })
        }, 30000)
      changed()
    }

    const occupied = await listening(port)

    if (!current() || signal.aborted) return

    if (occupied) {
      if (!(await verify(item, signal))) return fail("port")

      return ready(accept && previous?.status === "detected" && previous.url === item.url ? "external" : "detected")
    }

    if (accept) return fail("port")

    try {
      item.child = launch(id, port, config, files, managed)
    } catch (error) {
      return fail(error instanceof SapFailure ? "credentials" : "dependency")
    }

    const child = item.child

    const exited = (issue: "gateway" | "dependency") => {
      const latest = active.get(id)

      if (latest?.child !== child) return
      clearInterval(latest.timer)
      active.set(id, { id, url: item.url, status: "failed", issue })
      changed()
    }

    child.once("error", () => exited("dependency"))
    child.once("exit", () => exited("gateway"))
    const until = Date.now() + 30000

    while (current() && !signal.aborted && Date.now() < until) {
      if ((await listening(port)) && (await verify(item, signal))) return ready("running")
      await scheduler.wait(250, { signal }).catch(() => undefined)
    }

    if (!signal.aborted) fail("gateway")
  }

  return {
    view,
    stop,
    usable,
    start: (
      config: Connection,
      files: ReturnType<typeof binaries>,
      managed: boolean,
      signal: AbortSignal,
      accept: boolean,
      id?: ID,
    ) => Promise.all(selected(id).map((key) => start(key, config, files, managed, accept, signal))),
  }
}
