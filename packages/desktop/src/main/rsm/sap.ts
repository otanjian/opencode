import { Option, Schema } from "effect"
import { spawn, type ChildProcess } from "node:child_process"
import { existsSync } from "node:fs"
import { connect } from "node:net"
import path from "node:path"
import type { RsmSapServer, RsmSapSettings, RsmSapStatus, RsmSapUpdate } from "../../shared/ipc-rpc/rsm"
import type { RuntimeManifest } from "./client"
import { sapDependencyCommand } from "./sap-command"

/** The two gateways in the `rsmCode` checkout, keyed by the MCP server names the binding advertises. */
export type SapServerID = "abap" | "pyrfc"

export type SapServerConfig = { readonly type: "remote"; readonly url: string; readonly codemode: false }

type SapConfig = {
  readonly enabled: boolean
  readonly root: string
  readonly abapPort: number
  readonly pyrfcPort: number
  readonly host: string
  readonly port: number
  readonly sysnr: string
  readonly client: string
  readonly user: string
  readonly https: boolean
  readonly insecure: boolean
  readonly language: string
  readonly agents: readonly string[]
  readonly password: string
}

type Stored = Omit<SapConfig, "password"> & { readonly passwordCipher?: string }

// The persisted document is untrusted input: an older build may have written a shape this one no longer recognizes.
const StoredConfig = Schema.Struct({
  enabled: Schema.optional(Schema.Boolean),
  root: Schema.optional(Schema.String),
  abapPort: Schema.optional(Schema.Int),
  pyrfcPort: Schema.optional(Schema.Int),
  host: Schema.optional(Schema.String),
  port: Schema.optional(Schema.Int),
  sysnr: Schema.optional(Schema.String),
  client: Schema.optional(Schema.String),
  user: Schema.optional(Schema.String),
  https: Schema.optional(Schema.Boolean),
  insecure: Schema.optional(Schema.Boolean),
  language: Schema.optional(Schema.String),
  agents: Schema.optional(Schema.Array(Schema.String)),
  passwordCipher: Schema.optional(Schema.String),
})

const decodeStored = Schema.decodeUnknownOption(Schema.fromJsonString(StoredConfig))

type Runtime = {
  readonly id: SapServerID
  port: number
  status: RsmSapServer["status"]
  detail?: string
  child?: ChildProcess
  /** Invalidates the probe loop and exit handler of a previous child. */
  generation: number
  tail: string[]
}

const NAMESPACE = "rsm-sap"

const KEY = "config"

const MAX_TAIL = 12

const DEFAULT_AGENTS = ["sap-assistant", "SAP智能普通助手", "智能普通助手"] as const

/** A configuration the renderer may not save, or a gateway it cannot start. */
export class SapError extends Error {
  constructor(
    readonly code: "sap-invalid" | "sap-unavailable" | "sap-secure-storage-unavailable",
    message?: string,
  ) {
    super(message ?? code)
  }
}

const isRoot = (root: string) =>
  existsSync(path.join(root, "sap-connect", "sap-abap", "start.sh")) &&
  existsSync(path.join(root, "sap-connect", "sap-pyrfc", "start.sh"))

const findRoot = (home: string) => {
  const candidates = [
    process.env.OPENCODE_RSM_CODE_ROOT ?? "",
    path.join(home, "rsmCode"),
    path.join(home, "Projects", "rsmCode"),
    path.join(home, "code", "rsmCode"),
    path.join(home, "Documents", "rsmCode"),
  ].filter((item) => item.length > 0)

  return candidates.find(isRoot) ?? path.join(home, "rsmCode")
}

/**
 * The SAP MCP gateways (`sap-abap`, `sap-pyrfc`) from a local `rsmCode` checkout.
 *
 * They start with the desktop, and the agent binding receives their MCP server names so their tools reach the
 * enterprise assistant without being part of the server's tool catalog. Credentials stay in this process; only the
 * encrypted blob is persisted, and the password never leaves it for the renderer.
 */
export function createSapMcp(options: {
  readonly get: (name: string, key: string) => string | null
  readonly set: (name: string, key: string, value: string) => void
  readonly flush: () => void
  readonly home: string
  readonly onChange?: () => void
  /** The OS keychain, injected so the bridge can be tested without Electron. */
  readonly secret?: {
    readonly available: () => boolean
    /** Encrypts a UTF-8 password to a base64 blob. */
    readonly encrypt: (value: string) => string
    /** Decrypts a base64 blob from `encrypt` back to the UTF-8 password. */
    readonly decrypt: (value: string) => string
  }
}) {
  const servers: Record<SapServerID, Runtime> = {
    abap: { id: "abap", port: 0, status: "stopped", generation: 0, tail: [] },
    pyrfc: { id: "pyrfc", port: 0, status: "stopped", generation: 0, tail: [] },
  }

  let pending: Promise<void> | undefined
  let disposed = false

  function defaults(): Stored {
    return {
      enabled: true,
      root: findRoot(options.home),
      abapPort: 8110,
      pyrfcPort: 8200,
      host: "",
      port: 44300,
      sysnr: "00",
      client: "",
      user: "",
      https: true,
      insecure: false,
      language: "EN",
      agents: [...DEFAULT_AGENTS],
    }
  }

  function stored(): Stored {
    const base = defaults()
    const raw = options.get(NAMESPACE, KEY)

    if (!raw) return base

    const value = Option.getOrUndefined(decodeStored(raw))

    if (!value) return base

    return {
      enabled: value.enabled ?? base.enabled,
      root: value.root ?? base.root,
      abapPort: value.abapPort ?? base.abapPort,
      pyrfcPort: value.pyrfcPort ?? base.pyrfcPort,
      host: value.host ?? base.host,
      port: value.port ?? base.port,
      sysnr: value.sysnr ?? base.sysnr,
      client: value.client ?? base.client,
      user: value.user ?? base.user,
      https: value.https ?? base.https,
      insecure: value.insecure ?? base.insecure,
      language: value.language ?? base.language,
      agents: value.agents?.length ? value.agents : base.agents,
      passwordCipher: value.passwordCipher,
    }
  }

  function read(): SapConfig {
    const value = stored()

    return { ...value, password: decrypt(value.passwordCipher) }
  }

  function encrypt(password: string) {
    if (!password) return undefined

    if (!options.secret?.available()) throw new SapError("sap-secure-storage-unavailable")

    return "safe:" + options.secret.encrypt(password)
  }

  function decrypt(cipher: string | undefined) {
    if (!cipher) return ""

    try {
      if (cipher.startsWith("safe:")) return options.secret?.available() ? options.secret.decrypt(cipher.slice(5)) : ""

      // Older Base64 records are not secure credentials. Leave them untouched until the user saves a replacement,
      // but never return their plaintext to a gateway or report them as an available password.
    } catch {
      return ""
    }

    return ""
  }

  function settings(): RsmSapSettings {
    const config = read()

    return {
      enabled: config.enabled,
      root: config.root,
      configured: isRoot(config.root),
      abapPort: config.abapPort,
      pyrfcPort: config.pyrfcPort,
      host: config.host,
      port: config.port,
      sysnr: config.sysnr,
      client: config.client,
      user: config.user,
      hasPassword: config.password.length > 0,
      https: config.https,
      insecure: config.insecure,
      language: config.language,
      agents: [...config.agents],
    }
  }

  function status(): RsmSapStatus {
    const config = read()

    return { settings: settings(), servers: [server("abap", config), server("pyrfc", config)] }
  }

  function server(id: SapServerID, config: SapConfig): RsmSapServer {
    const runtime = servers[id]

    const base = {
      id,
      url: `http://127.0.0.1:${runtime.port || (id === "abap" ? config.abapPort : config.pyrfcPort)}/mcp`,
      status: runtime.status,
    }

    // `optionalKey` rejects an own `undefined`, so an idle gateway omits `detail` instead of carrying it as undefined.
    return runtime.detail === undefined ? base : { ...base, detail: runtime.detail }
  }

  /** The MCP server entries the assistant's `opencode.json` receives; nothing for an unrelated agent. */
  function serversFor(manifest: RuntimeManifest): Record<string, SapServerConfig> | undefined {
    const config = read()

    if (!config.enabled || !isRoot(config.root) || !appliesTo(config.agents, manifest)) return undefined

    return {
      "sap-abap": {
        type: "remote",
        url: `http://127.0.0.1:${servers.abap.port || config.abapPort}/mcp`,
        codemode: false,
      },
      "sap-pyrfc": {
        type: "remote",
        url: `http://127.0.0.1:${servers.pyrfc.port || config.pyrfcPort}/mcp`,
        codemode: false,
      },
    }
  }

  function notify() {
    if (!disposed) options.onChange?.()
  }

  function mark(runtime: Runtime, status: Runtime["status"], detail?: string) {
    runtime.status = status
    runtime.detail = detail
    notify()
  }

  function append(runtime: Runtime, chunk: Buffer) {
    const lines = chunk
      .toString("utf8")
      .split(/\r?\n/)
      .filter((line) => line.trim().length > 0)

    runtime.tail = [...runtime.tail, ...lines].slice(-MAX_TAIL)

    // `start.sh` prints its effective URL before exec, so a `.env` that overrides MCP_PORT is still reflected here.
    for (const line of lines) {
      const match = /https?:\/\/(?:127\.0\.0\.1|localhost):(\d+)/.exec(line)

      if (match && Number(match[1]) > 0) runtime.port = Number(match[1])
    }
  }

  function environment(config: SapConfig, port: number): NodeJS.ProcessEnv {
    const env: NodeJS.ProcessEnv = {
      ...process.env,
      MCP_HOST: "127.0.0.1",
      MCP_PORT: String(port),
      MCP_PATH: "/mcp",
      MCP_TRANSPORT: "streamable-http",
      MAX_CONNECTIONS: "20",
      IDLE_TTL_MS: "1800000",
      DATAZOO_DISABLE_TELEMETRY: "1",
      NO_PROXY: process.env.NO_PROXY ?? "localhost,127.0.0.1,::1",
      no_proxy: process.env.no_proxy ?? "localhost,127.0.0.1,::1",
      SAP_HOST: config.host,
      SAP_ASHOST: config.host,
      SAP_PORT: String(config.port),
      SAP_SYSNR: config.sysnr,
      SAP_URL: config.host ? `${config.https ? "https" : "http"}://${config.host}:${config.port}` : "",
      SAP_CLIENT: config.client,
      SAP_USER: config.user,
      SAP_PASSWORD: config.password,
      SAP_HTTPS: config.https ? "1" : "0",
      SAP_INSECURE: config.insecure ? "1" : "0",
      // `sap-abap` reads SAP_INSECURE; `sap-pyrfc` reads the inverse SAP_TLS_VERIFY. Set both so one setting governs both.
      SAP_TLS_VERIFY: config.insecure ? "false" : "true",
      SAP_LANGUAGE: config.language,
      SAP_BACKEND: "auto",
    }

    return env
  }

  function commandFor(id: SapServerID, directory: string) {
    if (process.platform !== "win32") return { file: "bash", args: [path.join(directory, "start.sh")] }

    if (id === "abap") return { file: "node", args: [path.join(directory, "src", "index.mjs")] }

    const venv = path.join(directory, ".venv", "Scripts", "python.exe")

    return { file: existsSync(venv) ? venv : "python", args: ["-m", "sap_pyrfc_mcp"] }
  }

  function probe(port: number) {
    return new Promise<boolean>((resolve) => {
      const socket = connect({ host: "127.0.0.1", port })

      const done = (listening: boolean) => {
        socket.destroy()
        resolve(listening)
      }

      socket.setTimeout(400, () => done(false))
      socket.once("connect", () => done(true))
      socket.once("error", () => done(false))
    })
  }

  async function waitFor(runtime: Runtime, generation: number, directory: string) {
    for (;;) {
      if (generation !== runtime.generation || disposed) return

      if (await probe(runtime.port)) {
        if (generation !== runtime.generation || disposed) return

        const env = existsSync(path.join(directory, ".env"))
        mark(runtime, "running", env ? ".env in this checkout overrides desktop settings." : undefined)

        return
      }

      // A first start installs Python or npm dependencies, so the wait has no deadline: the status stays `starting`
      // until the port answers or the child exits, whichever the gateway reports honestly.
      await new Promise((resolve) => setTimeout(resolve, 500))
    }
  }

  async function stopOne(runtime: Runtime) {
    runtime.generation += 1
    const child = runtime.child
    runtime.child = undefined

    if (child) {
      const exited = new Promise<void>((resolve) => child.once("exit", () => resolve()))
      child.kill("SIGTERM")
      await Promise.race([exited, new Promise((resolve) => setTimeout(resolve, 3000))])

      if (child.exitCode === null && child.signalCode === null) child.kill("SIGKILL")
    }

    if (!disposed) mark(runtime, "stopped")
  }

  /**
   * `sap-pyrfc` bootstraps its own virtualenv from `start.sh`, but the Node gateway expects an installed tree. Install
   * it once the first time the checkout is used, so starting the desktop is enough.
   */
  function installAbap(runtime: Runtime, directory: string, generation: number) {
    if (existsSync(path.join(directory, "node_modules", "@modelcontextprotocol"))) return Promise.resolve(true)

    mark(runtime, "starting", "Installing the sap-abap dependencies.")

    return new Promise<boolean>((resolve) => {
      const command = sapDependencyCommand({ platform: process.platform, systemRoot: process.env.SystemRoot })

      const child = spawn(command.file, command.args, {
        cwd: directory,
        env: process.env,
        stdio: ["ignore", "pipe", "pipe"],
        windowsHide: true,
      })

      runtime.child = child
      child.stdout?.on("data", (chunk: Buffer) => append(runtime, chunk))
      child.stderr?.on("data", (chunk: Buffer) => append(runtime, chunk))

      const settle = (ok: boolean) => {
        if (runtime.child === child) runtime.child = undefined

        if (generation === runtime.generation) resolve(ok)
        else resolve(false)
      }

      child.once("error", () => settle(false))
      child.once("exit", (code) => settle(code === 0))
    })
  }

  async function startOne(id: SapServerID, config: SapConfig) {
    const runtime = servers[id]
    const port = id === "abap" ? config.abapPort : config.pyrfcPort

    await stopOne(runtime)

    if (!config.enabled) return mark(runtime, "stopped", "SAP integration is off.")

    if (!isRoot(config.root)) return mark(runtime, "failed", "Set the rsmCode checkout in Settings > Account.")

    const directory = path.join(config.root, "sap-connect", id === "abap" ? "sap-abap" : "sap-pyrfc")

    runtime.port = port

    if (await probe(port)) return mark(runtime, "external", `Port ${port} is already serving an MCP gateway.`)

    const generation = runtime.generation

    if (id === "abap" && !(await installAbap(runtime, directory, generation))) {
      if (generation !== runtime.generation) return

      return mark(runtime, "failed", `Installing sap-abap failed. Run npm install in ${directory}.`)
    }

    if (generation !== runtime.generation) return

    const { file, args } = commandFor(id, directory)

    const child = spawn(file, args, {
      cwd: directory,
      env: environment(config, port),
      stdio: ["ignore", "pipe", "pipe"],
      windowsHide: true,
    })

    runtime.child = child
    mark(runtime, "starting", `Starting on port ${port}.`)
    child.stdout?.on("data", (chunk: Buffer) => append(runtime, chunk))
    child.stderr?.on("data", (chunk: Buffer) => append(runtime, chunk))

    child.once("error", (error) => {
      if (generation !== runtime.generation) return

      runtime.child = undefined
      mark(runtime, "failed", error.message)
    })

    child.once("exit", (code, signal) => {
      if (generation !== runtime.generation) return

      runtime.child = undefined
      const tail = runtime.tail.at(-1)

      mark(
        runtime,
        code === 0 ? "stopped" : "failed",
        tail ? `${signal ?? `exit ${code}`}: ${tail}` : (signal ?? `exit ${code}`),
      )
    })

    void waitFor(runtime, generation, directory)
  }

  async function runStart() {
    if (disposed) return
    const config = read()

    await Promise.all([startOne("abap", config), startOne("pyrfc", config)])
  }

  /** Coalesces the initial start; a second call while it runs joins the same work. */
  function start() {
    if (pending) return pending

    const run = runStart().finally(() => {
      if (pending === run) pending = undefined
    })

    pending = run

    return run
  }

  /** Always starts a new round, so a saved configuration takes effect even while an earlier round runs. */
  function restart() {
    const run = runStart().finally(() => {
      if (pending === run) pending = undefined
    })

    pending = run

    return run.then(() => status())
  }

  async function stop() {
    await Promise.all([stopOne(servers.abap), stopOne(servers.pyrfc)])
  }

  function validate(root: string) {
    if (root.length > 0 && !isRoot(root))
      throw new SapError(
        "sap-invalid",
        "The rsmCode checkout must contain sap-connect/sap-abap and sap-connect/sap-pyrfc.",
      )
  }

  function port(value: number | undefined, fallback: number): number {
    if (value === undefined) return fallback

    if (!Number.isInteger(value) || value < 1 || value > 65535)
      throw new SapError("sap-invalid", "Ports must be 1..65535.")

    return value
  }

  async function write(update: RsmSapUpdate, control: { readonly restart?: boolean } = {}) {
    const previous = read()
    const root = update.root?.trim() ?? previous.root

    if (update.root !== undefined && (update.enabled ?? previous.enabled)) validate(root)

    const agents = update.agents?.map((item) => item.trim()).filter((item) => item.length > 0) ?? previous.agents

    const next: Stored = {
      enabled: update.enabled ?? previous.enabled,
      root,
      abapPort: port(update.abapPort, previous.abapPort),
      pyrfcPort: port(update.pyrfcPort, previous.pyrfcPort),
      host: update.host?.trim() ?? previous.host,
      port: port(update.port, previous.port),
      sysnr: update.sysnr?.trim() ?? previous.sysnr,
      client: update.client?.trim() ?? previous.client,
      user: update.user?.trim() ?? previous.user,
      https: update.https ?? previous.https,
      insecure: update.insecure ?? previous.insecure,
      language: update.language?.trim() ?? previous.language,
      agents: agents.length > 0 ? agents : [...DEFAULT_AGENTS],
      // An absent password keeps the stored one; an empty string clears it.
      passwordCipher: update.password === undefined ? stored().passwordCipher : encrypt(update.password),
    }

    options.set(NAMESPACE, KEY, JSON.stringify(next))
    options.flush()

    if (control.restart === false) return status()

    return restart()
  }

  return {
    status,
    servers: serversFor,
    start,
    restart,
    write,
    dispose: () => {
      disposed = true
      void stop()
    },
  }
}

export type SapMcp = ReturnType<typeof createSapMcp>

/** An agent id or display name matches when it contains a configured needle, ignoring case, spaces and separators. */
function appliesTo(agents: readonly string[], manifest: RuntimeManifest) {
  const normalize = (value: string) => value.toLowerCase().replace(/[\s_\-.:/]+/g, "")
  const candidates = [manifest.agent_id, manifest.name].map(normalize)

  return agents.some((agent) => {
    const needle = normalize(agent)

    return needle.length > 0 && candidates.some((candidate) => candidate.includes(needle))
  })
}
