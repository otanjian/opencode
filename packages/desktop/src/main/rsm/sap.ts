import { Option, Schema } from "effect"
import { rm } from "node:fs/promises"
import path from "node:path"
import type {
  RsmSapAction,
  RsmSapInput,
  RsmSapIssue,
  RsmSapServer,
  RsmSapSettings,
  RsmSapStatus,
  RsmSapUpdate,
} from "../../shared/ipc-rpc/rsm"
import type { CatalogScope, RuntimeManifest } from "./client"
import { keyOf } from "./shared"
import { describe, parseConnection, SapProfile } from "./sap-connection"
import { createGateways, localBinaries, testGateway } from "./sap-gateways"
import { binaries, installSap, managedReady, SapFailure, type sapSource } from "./sap-package"

const Connections = Schema.Struct({ abap: Schema.optional(SapProfile), pyrfc: Schema.optional(SapProfile) })

type Settings = Omit<RsmSapSettings, "configured"> & {
  root: string
  abapPort: number
  pyrfcPort: number
}

type Stored = Settings &
  SapProfile & {
    readonly connections?: typeof Connections.Type
  }

// Local migrations and the package verifier can seed legacy settings. IPC accepts only a connection or startup choice.
type Update = RsmSapUpdate & Partial<Settings & Omit<SapProfile, "passwordCipher">> & { password?: string }

// The persisted document is untrusted input: an older build may have written a shape this one no longer recognizes.
const StoredConfig = Schema.Struct({
  connections: Schema.optional(Connections),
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

export class SapError extends Error {
  constructor(
    readonly code: "sap-invalid" | "sap-unavailable" | "sap-secure-storage-unavailable",
    message?: string,
  ) {
    super(message ?? code)
  }
}

const namespace = "rsm-sap"

const defaults: Stored = {
  enabled: false,
  root: "",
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
  agents: [],
}

const component = Schema.decodeUnknownOption(
  Schema.fromJsonString(
    Schema.Struct({
      name: Schema.String.check(Schema.isPattern(/^sap-[a-zA-Z0-9]{6}$/)),
      version: Schema.String.check(Schema.isPattern(/^\d+\.\d+\.\d+$/)),
    }),
  ),
)

type Account = { session: AbortController; key: string; tenantId: string; source: ReturnType<typeof sapSource> }

type State =
  | { status: "idle"; issue?: RsmSapIssue }
  | { status: "busy"; action: RsmSapAction; controller: AbortController; done: Promise<void> }
  | { status: "disposed" }

function transition(state: State, event: State) {
  if (state.status === "disposed") return state

  if (state.status === "busy" && event.status === "busy" && event.action !== "stop") return state

  return event
}

function valid(config: Stored) {
  return (
    config.abapPort !== config.pyrfcPort &&
    [config.abapPort, config.pyrfcPort, config.port].every(
      (port) => Number.isInteger(port) && port > 0 && port <= 65535,
    )
  )
}

function connection(config: Stored) {
  return JSON.stringify([
    config.root,
    config.abapPort,
    config.pyrfcPort,
    config.host,
    config.port,
    config.user,
    config.sysnr,
    config.client,
    config.passwordCipher,
    config.https,
    config.insecure,
    config.language,
    config.connections,
  ])
}

export function createSapMcp(options: {
  readonly get: (name: string, key: string) => string | null
  readonly set: (name: string, key: string, value: string) => void
  readonly flush: () => boolean
  readonly home: string
  readonly components: string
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
  let state: State = { status: "idle" }
  let account: Account | undefined
  let config = defaults
  let restartRequired = false
  let closing = Promise.resolve()
  const gateways = createGateways(notify)
  const seen = new Set<string>()
  const read = (key: string) => options.get(namespace, key) ?? ""
  const selected = () => Option.getOrUndefined(component(read("component")))

  const legacy = () =>
    account && !read("claimed") && !read(account.key) && Option.getOrUndefined(decodeStored(read("config")))

  function notify() {
    if (state.status !== "disposed") options.onChange?.()
  }

  function persist(key: string, value: string) {
    const before = read(key)

    try {
      options.set(namespace, key, value)

      if (!options.flush()) throw new SapFailure("storage")
    } catch {
      options.set(namespace, key, before)
      throw new SapFailure("storage")
    }
  }

  function current() {
    if (config.root)
      return { component: "local" as const, root: config.root, files: localBinaries(config.root, options.home) }
    const entry = selected()

    if (!entry) return { component: "none" as const, root: "", files: undefined }
    const root = path.join(options.components, entry.name)

    return {
      component: "managed" as const,
      version: entry.version,
      root,
      files: managedReady(root) ? binaries(root) : undefined,
    }
  }

  // The shared profile remains the fallback for each gateway until the user edits that connection.
  const profile = (id: RsmSapServer["id"]): SapProfile => config.connections?.[id] ?? config

  function status(): RsmSapStatus {
    const entry = current()

    return {
      scope: account?.key ?? "",
      component: entry.component,
      ...(entry.component === "managed" && { version: entry.version }),
      ...(state.status === "busy" && { operation: state.action }),
      ...(state.status === "idle" && state.issue && { issue: state.issue }),
      legacy: !!legacy(),
      restartRequired,
      settings: { enabled: config.enabled, configured: !!entry.files, agents: config.agents },
      servers: gateways.view(config).map((server) => ({
        id: server.id,
        status: server.status,
        ...(server.issue && { issue: server.issue }),
        connection: describe(server.id, profile(server.id)),
      })),
    }
  }

  function matches(id: string) {
    return (
      !!account &&
      (/^sap-(assistant|workbench)(?:-[^\s/]+)?$/.test(id) ||
        id === "qirui-sap-assistant" ||
        config.agents.includes(id))
    )
  }

  function servers(manifest: Pick<RuntimeManifest, "tenant_id" | "agent_id">) {
    if (account?.tenantId !== manifest.tenant_id || !matches(manifest.agent_id)) return
    const ready = gateways.view(config).filter(gateways.usable)

    if (!ready.length) return

    return Object.fromEntries(
      ready.map((item) => ["sap-" + item.id, { type: "remote", url: item.url, codemode: false } as const]),
    )
  }

  function encrypt(value: string) {
    if (!value) return

    if (!options.secret?.available()) throw new SapError("sap-secure-storage-unavailable")

    try {
      return "safe:" + options.secret.encrypt(value)
    } catch {
      throw new SapError("sap-secure-storage-unavailable")
    }
  }

  function password(cipher?: string) {
    if (!cipher?.startsWith("safe:")) return ""

    try {
      if (options.secret?.available()) return options.secret.decrypt(cipher.slice(5))
    } catch {
      throw new SapFailure("credentials")
    }

    throw new SapFailure("credentials")
  }

  function check(scope: string) {
    if (!account || scope !== account.key || state.status === "disposed") throw new SapError("sap-unavailable")

    return account
  }

  function save(scope: string, next: Stored) {
    if (!valid(next)) throw new SapError("sap-invalid")
    persist(scope, JSON.stringify(next))

    if (connection(config) !== connection(next) && gateways.view(config).some(gateways.usable)) restartRequired = true
    config = next
  }

  function target(input: RsmSapInput) {
    const next = parseConnection(input, profile(input.gateway))

    if (!next) throw new SapError("sap-invalid")

    return next
  }

  async function test(input: RsmSapInput, scope: string) {
    const owner = check(scope)
    const entry = current()

    if (!entry.files || state.status === "busy") throw new SapError("sap-unavailable")
    const next = target(input)
    const signal = AbortSignal.any([owner.session.signal, AbortSignal.timeout(12000)])

    try {
      return await testGateway(input.gateway, next, input.password || password(next.passwordCipher), entry, signal)
    } catch (error) {
      if (error instanceof SapFailure && error.issue === "credentials")
        throw new SapError("sap-secure-storage-unavailable")

      return "failed" as const
    }
  }

  async function write(update: Update, scope: string) {
    check(scope)

    if (state.status === "busy") throw new SapError("sap-unavailable")
    const root = update.root?.trim() ?? config.root

    if (root && root !== config.root && !localBinaries(root, options.home)) throw new SapError("sap-invalid")

    const input = update.connection

    const next: Stored = input
      ? {
          ...config,
          enabled: update.enabled ?? config.enabled,
          connections: {
            ...config.connections,
            [input.gateway]: {
              ...target(input),
              ...(input.password && { passwordCipher: encrypt(input.password) }),
            },
          },
        }
      : {
          connections: config.connections,
          enabled: update.enabled ?? config.enabled,
          root,
          abapPort: update.abapPort ?? config.abapPort,
          pyrfcPort: update.pyrfcPort ?? config.pyrfcPort,
          host: update.host?.trim() ?? config.host,
          port: update.port ?? config.port,
          sysnr: update.sysnr?.trim() ?? config.sysnr,
          client: update.client?.trim() ?? config.client,
          user: update.user?.trim() ?? config.user,
          https: update.https ?? config.https,
          insecure: update.insecure ?? config.insecure,
          language: update.language?.trim() ?? config.language,
          agents: update.agents?.map((item) => item.trim()).filter(Boolean) ?? config.agents,
          passwordCipher: update.password === undefined ? config.passwordCipher : encrypt(update.password),
        }

    try {
      save(scope, next)
    } catch (error) {
      if (error instanceof SapError) throw error
      throw new SapError("sap-unavailable")
    }

    state = transition(state, { status: "idle" })
    notify()

    return status()
  }

  async function prepare(owner: Account, signal: AbortSignal) {
    const previous = selected()
    const next = await installSap(options.components, owner.source, signal)

    try {
      signal.throwIfAborted()
      persist("component", JSON.stringify(next))
    } catch (error) {
      await rm(path.join(options.components, next.name), { recursive: true, force: true })
      throw error
    }

    if (previous) await rm(path.join(options.components, previous.name), { recursive: true, force: true })
    notify()
  }

  async function run(owner: Account, action: RsmSapAction, signal: AbortSignal, id?: RsmSapServer["id"]) {
    await closing
    signal.throwIfAborted()

    if (action === "stop" || action === "restart" || action === "uninstall") {
      await gateways.stop(action === "uninstall" ? undefined : id)
      signal.throwIfAborted()

      if (!gateways.view(config).some(gateways.usable)) restartRequired = false

      if (action === "stop") return
    }

    if (action === "uninstall") {
      const entry = selected()
      const local = !!config.root
      save(owner.key, { ...config, enabled: false, root: "" })

      if (!local && entry) {
        await rm(path.join(options.components, entry.name), { recursive: true, force: true })
        persist("component", "")
      }

      return
    }

    if (action === "import") {
      const old = legacy()

      if (!old) throw new SapFailure("missing")
      save(owner.key, { ...defaults, ...old, enabled: false })
      persist("claimed", owner.key)

      if (config.root && !current().files) throw new SapFailure("dependency")

      return
    }

    if (action === "update" && (config.root || gateways.view(config).some(gateways.usable)))
      throw new SapFailure("dependency")

    if (action === "update" || (!current().files && (action === "retry" || action === "install"))) {
      await prepare(owner, signal)
      signal.throwIfAborted()

      // A missing legacy checkout must not block installation. Switch only after the managed files are verified.
      if (config.root) save(owner.key, { ...config, root: "" })
    }

    const entry = current()

    if (!entry.files) throw new SapFailure(entry.component === "none" ? "missing" : "dependency")

    if (action === "install" || action === "update") return

    if (!valid(config)) throw new SapFailure("port")
    const available = gateways.view(config).filter((item) => !id || item.id === id)

    if (available.every(gateways.usable)) return
    // Only a new child needs credentials. External listeners never touch the keychain.
    const secrets = new Map<string, string>()
    await gateways.start(
      {
        root: entry.root,
        abapPort: config.abapPort,
        pyrfcPort: config.pyrfcPort,
        credentials(id) {
          const item = profile(id)
          const cipher = item.passwordCipher ?? ""
          const value = secrets.get(cipher) ?? password(cipher)
          secrets.set(cipher, value)

          return { profile: item, password: value }
        },
      },
      entry.files,
      entry.component === "managed",
      signal,
      action === "external",
      id,
    )
  }

  async function control(action: RsmSapAction, scope: string, id?: RsmSapServer["id"]): Promise<RsmSapStatus> {
    const owner = check(scope)

    if (state.status === "busy") {
      const active = state

      if (action === "stop") {
        active.controller.abort()
        closing = Promise.all([closing, gateways.stop(), active.done]).then(() => undefined)
      } else {
        await active.done

        if (
          owner === account &&
          !active.controller.signal.aborted &&
          action === "retry" &&
          (active.action === "install" || active.action === "update") &&
          current().files
        )
          return control("retry", scope)

        return status()
      }
    }

    const controller = new AbortController()

    const done = run(owner, action, controller.signal, id).then(
      () => finish(),
      (error) => finish(error instanceof SapFailure ? error.issue : "storage"),
    )

    function finish(issue?: RsmSapIssue) {
      if (state.status !== "busy" || state.controller !== controller) return
      state = transition(state, { status: "idle", issue })
      notify()
    }

    state = transition(state, { status: "busy", action, controller, done })
    notify()
    await done

    return status()
  }

  function connect(next?: { scope: CatalogScope; source: Account["source"] }) {
    if (state.status === "disposed") return
    const key = next && keyOf([next.scope.origin, next.scope.userId, next.scope.tenantId])

    if (key && key === account?.key) return

    if (state.status === "busy") state.controller.abort()
    state = transition(state, { status: "idle" })
    account?.session.abort()
    account =
      next && key
        ? { session: new AbortController(), key, tenantId: next.scope.tenantId, source: next.source }
        : undefined
    config = key ? { ...defaults, ...Option.getOrUndefined(decodeStored(read(key))) } : defaults
    restartRequired = false
    closing = Promise.all([closing, gateways.stop()]).then(() => undefined)

    if (!key || seen.has(key)) return
    seen.add(key)

    if (config.enabled) void control("start", key)
  }

  return {
    status,
    servers,
    matches,
    write,
    test,
    control,
    connect,
    installFor: (id: string) => (account && matches(id) ? control("retry", account.key) : undefined),
    dispose: () => {
      connect()
      state = transition(state, { status: "disposed" })

      return closing
    },
  }
}

export type SapMcp = ReturnType<typeof createSapMcp>
