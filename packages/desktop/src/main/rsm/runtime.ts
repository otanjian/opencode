import { OpenCode } from "@opencode/client"
import {
  RsmChildMessage,
  RsmLocalTools,
  RsmServerTool,
  type RsmBinding,
  type RsmIntent,
} from "@opencode/schema/rsm-runtime"
import { RsmModel } from "@opencode/schema/rsm-model"
import { Option, Schema } from "effect"
import { spawn, type ChildProcess } from "node:child_process"
import { randomBytes } from "node:crypto"
import { mkdir, readFile, stat } from "node:fs/promises"
import type { RsmSync } from "@opencode/schema/rsm-sync"
import type { createSyncSources } from "./sync-sources"
import path from "node:path"
import { createInterface } from "node:readline"
import type { RsmAgentResult } from "../../shared/ipc-rpc/rsm"
import type { RsmBrokerOptions } from "./broker"
import { RuntimePackageError, type RuntimeManifest } from "./client"
import { installSkill } from "./packages"
import { sharedPool, publicSource, keyOf, save } from "./shared"
import { engineEnvironment } from "../service/engine-resources"

const localTools = new Map<string, string>([
  ...RsmLocalTools.map((name) => [name, name] as const),
  ["bash", "shell"],
  ["apply_patch", "patch"],
  ["skill", "skill"],
])

const decodeMessage = Schema.decodeUnknownOption(RsmChildMessage)

export type AccountIdentity = {
  readonly origin: string
  readonly instanceId: string
  readonly userId: string
  readonly tenantId: string
}

/**
 * The managed provider and its default model, as the non-secret half of a runtime's configuration.
 *
 * The key is never part of this document: it arrives over the private channel and stays in process memory. The
 * account and enterprise services read this file, so their catalog exposes the same model the UI selects.
 */
export function managedDocument(config: RsmModel.Managed) {
  const capabilities = config.model.capabilities

  return {
    $schema: "https://opencode.ai/config.json",
    model: `${RsmModel.providerID}/${config.model.id}`,
    providers: {
      [RsmModel.providerID]: {
        name: config.provider.name,
        package: RsmModel.packages[config.provider.protocol],
        settings: { baseURL: config.provider.base_url },
        models: {
          [config.model.id]: {
            name: config.model.name,
            capabilities: {
              tools: capabilities?.tools ?? true,
              input: capabilities?.input?.length ? capabilities.input : ["text"],
              output: capabilities?.output?.length ? capabilities.output : ["text"],
              temperature: capabilities?.temperature,
            },
            limit: config.model.limits,
          },
        },
      },
    },
  }
}

type McpServers = Readonly<Record<string, { readonly type: "remote"; readonly url: string; readonly codemode: false }>>

const fields = Schema.Record(Schema.String, Schema.Unknown)

const decodeDocument = Schema.decodeUnknownSync(
  Schema.fromJsonString(
    Schema.StructWithRest(
      Schema.Struct({
        model: Schema.optionalKey(Schema.String),
        providers: Schema.optionalKey(fields),
        mcp: Schema.optionalKey(
          Schema.StructWithRest(Schema.Struct({ servers: Schema.optionalKey(fields) }), [fields]),
        ),
      }),
      [fields],
    ),
  ),
)

function readDocument(file: string) {
  return readFile(file, "utf8").catch((error: NodeJS.ErrnoException) => {
    if (error.code !== "ENOENT") throw error

    return "{}"
  })
}

async function updateDocument(directory: string, config: RsmModel.Managed | undefined, mcp?: McpServers) {
  const file = path.join(directory, "opencode.json")
  const current = await readDocument(file)
  const local = { ...decodeDocument(current) }
  const providers = { ...local.providers }

  delete providers[RsmModel.providerID]

  if (local.model?.startsWith(RsmModel.providerID + "/")) delete local.model

  if (local.providers) local.providers = providers

  if (config) {
    const document = managedDocument(config)
    local.model = document.model
    local.providers = { ...providers, ...document.providers }
  }

  // Only a gateway entry we added and the user has not edited can follow a port change.
  const index = path.join(directory, "rdai-mcp.json")
  const previous = mcp || local.mcp?.servers ? await readDocument(index) : "{}"
  const owned = Schema.decodeUnknownSync(Schema.fromJsonString(fields))(previous)
  const servers = { ...local.mcp?.servers }
  const next: Record<string, string> = {}
  const replaced = new Set<string>()

  for (const [name, server] of Object.entries(servers)) {
    if (owned[name] !== keyOf([JSON.stringify(server)])) continue
    replaced.add(name)
    delete servers[name]
  }

  for (const [name, server] of Object.entries(mcp ?? {})) {
    if (Object.hasOwn(servers, name) || Object.hasOwn(local.mcp ?? {}, name)) continue
    servers[name] = server
    next[name] = keyOf([JSON.stringify(server)])
  }

  if (local.mcp?.servers || Object.keys(servers).length) local.mcp = { ...local.mcp, servers }

  const body = JSON.stringify({ $schema: "https://opencode.ai/config.json", ...local }, null, 2)

  if (body !== current) await save(file, body)

  if (JSON.stringify(next) !== previous) await save(index, JSON.stringify(next))

  return { names: Object.keys(next), replaced }
}

export function createDesktopRuntime(options: {
  root: string
  /** The real home directory a service that is not tied to an agent starts in. */
  home: string
  command: () => Promise<readonly string[]>
  credential: (url: string, connection?: { id: string; password: string }) => void
  changed: () => void
  /** Local MCP servers an agent may use, keyed by the names its binding also lists. */
  mcp?: (manifest: RuntimeManifest) => McpServers | undefined
  sync?: {
    sources: ReturnType<typeof createSyncSources>
    installations: NonNullable<RsmBrokerOptions["installations"]>
  }
}) {
  type Endpoint = { url: string; key: string; directory: string; name: string; agentId: string }

  type Managed = {
    config: string
    mcp?: McpServers
    send: (config: RsmModel.Managed | undefined) => void
  }

  const endpoints = new Map<string, Endpoint>()

  const workers = new Map<
    string,
    {
      agent: string
      ready: Promise<RsmAgentResult>
      stop: () => void
      revision: string
      refresh: () => Promise<void>
    } & Managed
  >()

  let account:
    | ({ identity: string; stop: () => void; directory: string; url?: string; ready: Promise<boolean> } & Managed)
    | undefined

  // A sync can release the snapshot while a service is still starting; the generation makes that start a no-op.
  let accountStart = 0
  let starting: { identity: string; ready: Promise<boolean> } | undefined
  let managedConfig: RsmModel.Managed | undefined

  // Writes for one directory are serialized so a quick refresh cannot leave the older document on disk.
  const writes = new Map<string, Promise<Awaited<ReturnType<typeof updateDocument>>>>()

  function writeConfig(directory: string, config: RsmModel.Managed | undefined, mcp?: McpServers) {
    const previous = writes.get(directory) ?? Promise.resolve()

    const next = previous
      .then(() => updateDocument(directory, config, mcp))
      .catch(() => ({ names: Array<string>(), replaced: new Set<string>() }))

    writes.set(directory, next)

    return next
  }

  function sendModel(child: ChildProcess, config: RsmModel.Managed | undefined) {
    if (!child.connected) return
    child.send({ type: "model-config", config: config ?? null }, () => {})
  }

  function apply(next: RsmModel.Managed | undefined) {
    managedConfig = next

    for (const entry of [account, ...workers.values()]) {
      if (!entry) continue
      void writeConfig(entry.config, next, entry.mcp)
      entry.send(next)
    }
  }

  const activate: NonNullable<RsmBrokerOptions["runtime"]> = async (
    request,
    manifest,
    signal,
    authorize,
    getPackage,
    callTool,
  ) => {
    const pool = sharedPool(options.root, { ...request, instanceId: manifest.instance_id })
    const scope = pool.identity
    const id = "rsm-" + keyOf([scope, request.id])
    const revision = manifest.manifest_revision
    const existing = options.sync?.installations.get(request, request.id)
    const workspace = existing?.manifest?.instance_id === manifest.instance_id ? existing.workspaceRevision : undefined
    const server = "rsm:" + keyOf([id, workspace ?? revision])
    const active = workers.get(id)
    const mcp = options.mcp?.(manifest)

    if (request.action === "launch" && active?.revision === revision) {
      await active.refresh()

      return active.ready
    }

    if (request.action === "launch" && active) active.stop()

    const tools: Record<string, string> = {}
    const serverTools: RsmServerTool[] = []

    if (
      manifest.requirements.invalid_skills.length ||
      manifest.compatibility.unsupported.includes("distribution_forbidden")
    )
      return { status: "incompatible" }

    if (request.action === "launch") {
      if (
        !manifest.compatibility.executable ||
        !manifest.requirements.tools_enumerated ||
        new Set(manifest.skills.map((s) => s.name)).size !== manifest.skills.length
      )
        return { status: "incompatible" }

      for (const tool of manifest.tools) {
        if (tool.execution === "server") {
          const definition = Schema.decodeUnknownOption(RsmServerTool)(tool)

          if (tool.compatibility === "supported" && Option.isSome(definition)) {
            if (localTools.has(definition.value.name)) {
              if (tool.required) return { status: "incompatible" }

              continue
            }

            if (serverTools.some((item) => item.name === definition.value.name)) return { status: "incompatible" }
            serverTools.push(definition.value)
            continue
          }

          if (tool.required) return { status: "incompatible" }
          continue
        }

        const name = localTools.get(tool.tool_id.toLowerCase())

        if (!name || tool.execution !== "local" || tool.compatibility !== "supported") {
          if (tool.required) return { status: "incompatible" }
          continue
        }

        tools[name] = tool.tool_id
      }
    }

    const root = path.join(options.root, scope, server.slice(4))

    const owner: RsmSync.Identity = {
      origin: request.origin,
      instance_id: manifest.instance_id,
      user_id: request.userId,
      tenant_id: request.tenantId,
    }

    const directory = path.join(root, "workspace")
    const config = path.join(root, "config")
    const skills: RsmBinding["skills"][number][] = []
    const packages = path.join(root, "packages")

    try {
      for (const skill of manifest.skills) {
        const shared = publicSource(skill.authorization_source, skill.resource_id)

        const old =
          shared &&
          existing?.manifest?.skills.some(
            (item) => item.resource_id === skill.resource_id && item.digest === skill.digest,
          )

        const installed = await installSkill(
          shared ? pool.skills : packages,
          skill,
          async () => {
            if (request.action !== "install") throw new RuntimePackageError("changed")

            return getPackage(skill)
          },
          old ? packages : undefined,
        )

        signal.throwIfAborted()

        if (
          request.action === "launch" &&
          (await authorize({ kind: "skill", resource_id: skill.resource_id, digest: skill.digest }))
        )
          skills.push(installed)
      }
    } catch (error) {
      signal.throwIfAborted()

      return { status: error instanceof RuntimePackageError ? error.status : "incompatible" }
    }

    if (request.action === "install") return { status: "ready", localId: id, server }
    const lifetime = new AbortController()
    const stop = () => lifetime.abort()
    const abort = AbortSignal.any([signal, lifetime.signal])

    const remove = () => {
      if (workers.get(id)?.stop !== stop) return
      const worker = workers.get(id)

      if (worker?.mcp) void writeConfig(worker.config, managedConfig)
      workers.delete(id)
      const endpoint = endpoints.get(server)
      endpoints.delete(server)

      if (endpoint) options.credential(endpoint.url)
    }

    abort.addEventListener("abort", remove, { once: true })

    // The catalog document must exist before the service reads its configuration at boot.
    const managedServers = await writeConfig(config, managedConfig, mcp)
    let service: ReturnType<typeof OpenCode.make> | undefined
    let updating = Promise.resolve()

    // Update the live Location in place. Restarting its worker interrupts unrelated requests in the same chat.
    async function refresh() {
      if (!service || abort.aborted) return
      const desired = options.mcp?.(manifest)

      if (JSON.stringify(entry.mcp) === JSON.stringify(desired)) return
      const allowed = desired && (await authorize({ kind: "model" }))
      const updated = allowed ? desired : undefined
      const location = { directory }
      const signal = AbortSignal.any([abort, AbortSignal.timeout(10000)])
      const before = await service.mcp.list({ location }, { signal })
      const document = await writeConfig(config, managedConfig, updated)

      for (const server of document.replaced) {
        if (!document.names.includes(server) && before.data.some((item) => item.name === server))
          await service.experimental.mcp.remove({ server, location }, { signal })
      }

      for (const server of document.names) {
        const value = updated?.[server]
        const previous = before.data.find((item) => item.name === server)

        if (!value || (previous && (!document.replaced.has(server) || previous.status.status === "disabled"))) continue

        if (entry.mcp?.[server]?.url !== value.url || !previous)
          await service.experimental.mcp.add({ server, location, config: value }, { signal })
      }

      entry.mcp = updated
    }

    let childRef: ReturnType<typeof spawn> | undefined

    const ready = (async (): Promise<RsmAgentResult> => {
      await mkdir(directory, { recursive: true, mode: 0o700 })
      const preference = manifest.model_preference

      const requested =
        preference?.provider && preference.model ? preference.provider + "/" + preference.model : preference?.model

      // An agent that names the managed model by its server identity inherits the local managed provider. Any other
      // preference uses the catalog as before, so a mismatch still asks for configuration instead of borrowing a key.
      const model =
        managedConfig &&
        preference?.model === managedConfig.model.id &&
        (!preference.provider || preference.provider === managedConfig.provider.id)
          ? RsmModel.providerID + "/" + managedConfig.model.id
          : requested

      const binding: RsmBinding = {
        id,
        name: manifest.name,
        description: manifest.description,
        instructions: manifest.instructions,
        model: model?.includes("/") ? model : null,
        tools,
        mcp: managedServers.names,
        server_tools: serverTools,
        plugins: manifest.desktop_plugins ?? [],
        skills,
      }

      const command = await options.command()
      abort.throwIfAborted()
      const password = randomBytes(32).toString("base64url")

      const child = spawn(
        command[0],
        [...command.slice(1), "serve", "--stdio", "--hostname", "127.0.0.1", "--port", "0"],
        {
          cwd: directory,
          stdio: ["pipe", "pipe", "pipe", "ipc"],
          serialization: "json",
          windowsHide: true,
          env: {
            ...process.env,
            ...engineEnvironment(command[0]),
            OPENCODE_PASSWORD: password,
            OPENCODE_SERVER_PASSWORD: password,
            OPENCODE_DB: path.join(root, "sessions.db"),
            OPENCODE_RSM_BRIDGE: "1",
            OPENCODE_RSM_SYNC_IDENTITY: JSON.stringify(owner),
            OPENCODE_CONFIG_PROJECT_DISABLE: "1",
            OPENCODE_DISABLE_CLAUDE_CODE: "1",
            OPENCODE_CONFIG_DIR: config,
            XDG_CONFIG_HOME: config,
            XDG_DATA_HOME: path.join(root, "data"),
            XDG_STATE_HOME: path.join(root, "state"),
            XDG_CACHE_HOME: path.join(root, "cache"),
          },
        },
      )

      childRef = child

      const address = Promise.withResolvers<string>()
      const accepted = Promise.withResolvers<void>()
      const preferred = Promise.withResolvers<void>()
      const channel = Promise.withResolvers<void>()
      void preferred.promise.catch(() => {})

      const onClose = () => {
        remove()
        options.changed()
        preferred.reject(new Error("Enterprise service closed"))
        address.reject(new Error("Enterprise service closed"))
        accepted.reject(new Error("Enterprise service closed"))
      }

      child.on("error", onClose)
      child.once("exit", onClose)
      child.stdin!.on("error", () => {})
      child.stderr!.resume()
      const listening = createInterface({ input: child.stdout! })
      listening.on("line", (line) => {
        const match = /^\{"url":"(http:\/\/127\.0\.0\.1:\d+)"\}$/.exec(line)

        if (match) address.resolve(match[1])
      })
      child.on("message", (raw) => {
        const event = decodeMessage(raw)

        if (Option.isNone(event)) return
        const message = event.value

        if (message.type === "channel-ready") {
          // The listener is installed now; the snapshot is safe to deliver and is replayed on every spawn.
          sendModel(child, managedConfig)
          channel.resolve()

          return
        }

        if (message.type === "model-ready") return preferred.resolve()

        if (message.type === "bound") return accepted.resolve()

        if (message.type === "model-config-applied") return

        if (message.type === "tool-call") {
          void (async () => {
            if (abort.aborted) return

            const reply = await callTool(message.call).catch(() => ({
              ok: false as const,
              message: "Server tool disconnected; result unknown. Do not replay automatically.",
            }))

            if (!abort.aborted && child.connected)
              child.send({ type: "tool-result", id: message.call.call_id, reply }, () => {})
          })()

          return
        }

        const check = async (intent: RsmIntent) => {
          const allowed = !abort.aborted && (await authorize(intent).catch(() => false))

          if (!abort.aborted && child.connected) child.send({ type: "decision", id: message.id, allowed }, () => {})
        }

        void check(message.intent)
      })

      const kill = () => {
        child.stdin!.end()
        child.kill()
      }

      abort.addEventListener("abort", kill, { once: true })
      child.once("exit", () => abort.removeEventListener("abort", kill))
      const timer = setTimeout(kill, 45_000)

      try {
        const initialized = Promise.all([address.promise, accepted.promise, channel.promise])
        child.send({ type: "bind", binding }, (err) => {
          if (err) kill()
        })
        const [url] = await initialized

        const client = OpenCode.make({
          baseUrl: url,
          headers: { Authorization: "Basic " + Buffer.from("opencode:" + password).toString("base64") },
        })

        service = client
        const agents = await client.agent.list({ location: { directory } }, { signal: abort })

        if (agents.data.every((agent) => agent.id !== id)) throw new Error("Enterprise agent registration failed")

        if (model) {
          // Wait on the client for the model plugins to activate in this new Location.
          const deadline = Date.now() + 5000

          for (;;) {
            const models = await client.model.list({ location: { directory } }, { signal: abort })

            const matches = models.data.filter((item) =>
              model.includes("/") ? item.providerID + "/" + item.id === model : item.id === model,
            )

            if (matches.length === 1) {
              child.send({ type: "model", model: matches[0].providerID + "/" + matches[0].id }, (err) => {
                if (err) kill()
              })
              await preferred.promise
              break
            }

            if (matches.length > 1 || Date.now() >= deadline) {
              kill()

              return { status: "model-unavailable" }
            }

            await new Promise((resolve) => setTimeout(resolve, 100))
          }
        }

        abort.throwIfAborted()

        endpoints.set(server, { url, key: server, directory, name: manifest.name, agentId: request.id })
        options.sync?.sources.register(owner, path.join(root, "sessions.db"))
        options.credential(url, { id: server, password })

        return { status: "ready", localId: id, server }
      } catch (error) {
        kill()
        throw error
      } finally {
        clearTimeout(timer)
      }
    })()

    const entry = {
      agent: request.id,
      ready,
      stop,
      revision,
      config,
      mcp,
      refresh: (): Promise<void> => {
        updating = updating.then(refresh).catch(() => undefined)

        return updating
      },
      send: (next: RsmModel.Managed | undefined) => {
        if (childRef) sendModel(childRef, next)
      },
    }

    workers.set(id, entry)

    try {
      const result = await ready

      if (result.status === "ready") await entry.refresh()

      if (result.status !== "ready" && workers.get(id) === entry) workers.delete(id)

      return result
    } catch (error) {
      if (workers.get(id) === entry) workers.delete(id)
      throw error
    }
  }

  function startAccount(input: AccountIdentity): Promise<boolean> {
    const identity = keyOf([input.origin, input.instanceId, input.userId, input.tenantId])

    if (account?.identity === identity) return account.ready

    if (starting?.identity === identity) return starting.ready
    stopAccount()

    const ready = prepareAccount(input, identity)

    starting = { identity, ready }

    return ready.finally(() => {
      if (starting?.ready === ready) starting = undefined
    })
  }

  async function prepareAccount(input: AccountIdentity, identity: string): Promise<boolean> {
    const generation = accountStart

    const root = path.join(
      options.root,
      keyOf([input.origin, input.userId, input.tenantId, input.instanceId]),
      "account",
    )

    const config = path.join(root, "config")
    const directory = options.home
    await mkdir(root, { recursive: true, mode: 0o700 })
    await writeConfig(config, managedConfig)

    const command = await options.command()

    // Logout, a tenant switch or a refusal may have released the snapshot while this start was preparing.
    if (accountStart !== generation) {
      void writeConfig(config, undefined)

      return false
    }

    const password = randomBytes(32).toString("base64url")

    const child = spawn(
      command[0],
      [...command.slice(1), "serve", "--stdio", "--hostname", "127.0.0.1", "--port", "0"],
      {
        cwd: directory,
        stdio: ["pipe", "pipe", "pipe", "ipc"],
        serialization: "json",
        windowsHide: true,
        env: {
          ...process.env,
          ...engineEnvironment(command[0]),
          OPENCODE_PASSWORD: password,
          OPENCODE_SERVER_PASSWORD: password,
          OPENCODE_DB: path.join(root, "sessions.db"),
          OPENCODE_RSM_BRIDGE: "1",
          OPENCODE_RSM_SYNC_IDENTITY: JSON.stringify({
            origin: input.origin,
            instance_id: input.instanceId,
            user_id: input.userId,
            tenant_id: input.tenantId,
          }),
          OPENCODE_RSM_BRIDGE_MODE: "account",
          OPENCODE_CONFIG_PROJECT_DISABLE: "1",
          OPENCODE_DISABLE_CLAUDE_CODE: "1",
          OPENCODE_CONFIG_DIR: config,
          XDG_CONFIG_HOME: config,
          XDG_DATA_HOME: path.join(root, "data"),
          XDG_STATE_HOME: path.join(root, "state"),
          XDG_CACHE_HOME: path.join(root, "cache"),
        },
      },
    )

    const address = Promise.withResolvers<string>()
    const channel = Promise.withResolvers<void>()
    const applied = Promise.withResolvers<void>()
    const lifetime = new AbortController()

    const entry: NonNullable<typeof account> = {
      identity,
      directory,
      config,
      stop: () => lifetime.abort(),
      send: (next) => sendModel(child, next),
      ready: Promise.resolve(false),
    }

    account = entry

    const remove = () => {
      if (entry.url) options.credential(entry.url)

      if (account !== entry) return
      account = undefined
      options.changed()
    }

    lifetime.signal.addEventListener("abort", () => {
      child.stdin!.end()
      child.kill()
      remove()
    })

    child.on("error", () => {
      address.reject(new Error("Account service closed"))
      channel.reject(new Error("Account service closed"))
      applied.reject(new Error("Account service closed"))
    })
    child.once("exit", () => {
      address.reject(new Error("Account service closed"))
      channel.reject(new Error("Account service closed"))
      applied.reject(new Error("Account service closed"))
      remove()
    })
    child.stdin!.on("error", () => {})
    child.stderr!.resume()
    const listening = createInterface({ input: child.stdout! })
    listening.on("line", (line) => {
      const match = /^\{"url":"(http:\/\/127\.0\.0\.1:\d+)"\}$/.exec(line)

      if (match) address.resolve(match[1])
    })
    child.on("message", (raw) => {
      const event = decodeMessage(raw)

      if (Option.isNone(event)) return
      const message = event.value

      if (message.type === "channel-ready") {
        // The account service waits for this snapshot before it starts listening, so it never serves without one.
        sendModel(child, managedConfig)
        channel.resolve()

        return
      }

      if (message.type === "model-config-applied") return applied.resolve()
    })

    const timer = setTimeout(() => {
      address.reject(new Error("Account service timeout"))
      channel.reject(new Error("Account service timeout"))
      applied.reject(new Error("Account service timeout"))
      child.kill()
    }, 45_000)

    entry.ready = (async () => {
      try {
        await Promise.all([channel.promise, applied.promise])
        const url = await address.promise
        clearTimeout(timer)
        entry.url = url
        options.sync?.sources.register(
          { origin: input.origin, instance_id: input.instanceId, user_id: input.userId, tenant_id: input.tenantId },
          path.join(root, "sessions.db"),
        )
        options.credential(url, { id: "rsm-account", password })
        options.changed()

        return true
      } catch {
        if (account === entry) account = undefined
        child.kill()
        options.changed()

        return false
      } finally {
        clearTimeout(timer)
      }
    })()

    return entry.ready
  }

  function stopAccount() {
    // A start still awaiting its command or config becomes a no-op instead of spawning after the release.
    accountStart += 1
    starting = undefined
    account?.stop()
  }

  return {
    activate,
    refreshMcp: () => Promise.all([...workers.values()].map((worker) => worker.refresh())),
    invalidate(agent: string) {
      for (const worker of workers.values()) {
        if (worker.agent === agent) worker.stop()
      }
    },
    async syncSources(owner: RsmSync.Identity) {
      const account = path.join(
        options.root,
        keyOf([owner.origin, owner.user_id, owner.tenant_id, owner.instance_id]),
        "account",
        "sessions.db",
      )

      const scope = { origin: owner.origin, userId: owner.user_id, tenantId: owner.tenant_id }

      // Saved installations predate sync registration. Resolve only their known, identity-bound paths.
      const installed = Object.keys(options.sync?.installations.list(scope) ?? {}).flatMap((agent) => {
        const installation = options.sync?.installations.get(scope, agent)

        if (!installation?.workspaceRevision || installation.manifest?.instance_id !== owner.instance_id) return []
        const directory = keyOf([owner.origin, owner.instance_id, owner.tenant_id, owner.user_id])
        const id = "rsm-" + keyOf([directory, agent])

        return [path.join(options.root, directory, keyOf([id, installation.workspaceRevision]), "sessions.db")]
      })

      for (const file of [account, ...installed]) {
        if (
          await stat(file).then(
            (value) => value.isFile(),
            () => false,
          )
        )
          options.sync?.sources.register(owner, file)
      }

      return options.sync?.sources.list(owner) ?? []
    },
    endpoints: () => [...endpoints.values()],
    account: {
      start: startAccount,
      stop: stopAccount,
      endpoint: () =>
        account?.url ? { url: account.url, directory: account.directory, name: "Account workspace" } : undefined,
    },
    setModelConfig: (config: RsmModel.Managed | null) => apply(config ?? undefined),
    dispose: () => {
      apply(undefined)
      stopAccount()

      for (const worker of workers.values()) worker.stop()
    },
  }
}
