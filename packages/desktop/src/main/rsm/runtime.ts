import { OpenCode } from "@opencode/client"
import { RsmChildMessage, type RsmBinding, type RsmIntent } from "@opencode/schema/rsm-runtime"
import { Option, Schema } from "effect"
import { spawn } from "node:child_process"
import { createHash, randomBytes } from "node:crypto"
import { mkdir } from "node:fs/promises"
import path from "node:path"
import { createInterface } from "node:readline"
import type { RsmAgentResult } from "../../shared/ipc-rpc/rsm"
import type { RsmBrokerOptions } from "./broker"
import { installSkill } from "./packages"

const localTools = new Map(
  Object.entries({
    read: "read",
    write: "write",
    edit: "edit",
    grep: "grep",
    glob: "glob",
    bash: "shell",
    skill: "skill",
  }),
)

const keyOf = (parts: string[]) => createHash("sha256").update(JSON.stringify(parts)).digest("hex")

const decodeMessage = Schema.decodeUnknownOption(RsmChildMessage)

export function createDesktopRuntime(options: {
  root: string
  command: () => Promise<readonly string[]>
  credential: (url: string, password?: string) => void
  changed: () => void
}) {
  type Endpoint = { url: string; key: string; directory: string; name: string; agentId: string }

  const endpoints = new Map<string, Endpoint>()
  const workers = new Map<string, { ready: Promise<RsmAgentResult>; stop: () => void; revision: string }>()

  const activate: NonNullable<RsmBrokerOptions["runtime"]> = async (
    request,
    manifest,
    signal,
    authorize,
    getPackage,
  ) => {
    const scope = keyOf([request.origin, manifest.instance_id, request.tenantId, request.userId])
    const id = "rsm-" + keyOf([scope, request.id])
    const revision = manifest.manifest_revision
    const server = "rsm:" + keyOf([id, revision])
    const active = workers.get(id)

    if (request.action === "launch" && active?.revision === revision) return active.ready

    if (request.action === "launch" && active) active.stop()

    const tools: Record<string, string> = {}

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
        const name = localTools.get(tool.tool_id.toLowerCase())

        if (!name || tool.execution !== "local" || tool.compatibility !== "supported") {
          if (tool.required) return { status: "incompatible" }
          continue
        }

        tools[name] = tool.tool_id
      }
    }

    const root = path.join(options.root, scope, server.slice(4))
    const directory = path.join(root, "workspace")
    const skills: RsmBinding["skills"][number][] = []

    for (const skill of manifest.skills) {
      const installed = await installSkill(path.join(root, "packages"), skill, () => getPackage(skill)).catch(
        () => undefined,
      )

      signal.throwIfAborted()

      if (!installed) return { status: "incompatible" }
      skills.push(installed)
    }

    if (request.action === "install") return { status: "ready", localId: id, server }
    const lifetime = new AbortController()
    const stop = () => lifetime.abort()
    const abort = AbortSignal.any([signal, lifetime.signal])

    const remove = () => {
      if (workers.get(id)?.stop !== stop) return
      workers.delete(id)
      const endpoint = endpoints.get(server)
      endpoints.delete(server)

      if (endpoint) options.credential(endpoint.url)
    }

    abort.addEventListener("abort", remove, { once: true })

    const ready = (async (): Promise<RsmAgentResult> => {
      await mkdir(directory, { recursive: true, mode: 0o700 })
      const preference = manifest.model_preference

      const model =
        preference?.provider && preference.model ? preference.provider + "/" + preference.model : preference?.model

      const binding: RsmBinding = {
        id,
        name: manifest.name,
        description: manifest.description,
        instructions: manifest.instructions,
        model: model?.includes("/") ? model : null,
        tools,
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
            OPENCODE_PASSWORD: password,
            OPENCODE_SERVER_PASSWORD: password,
            OPENCODE_DB: path.join(root, "sessions.db"),
            OPENCODE_RSM_BRIDGE: "1",
            OPENCODE_CONFIG_PROJECT_DISABLE: "1",
            OPENCODE_DISABLE_CLAUDE_CODE: "1",
            OPENCODE_CONFIG_DIR: path.join(root, "config"),
            XDG_CONFIG_HOME: path.join(root, "config"),
            XDG_DATA_HOME: path.join(root, "data"),
            XDG_STATE_HOME: path.join(root, "state"),
            XDG_CACHE_HOME: path.join(root, "cache"),
          },
        },
      )

      const address = Promise.withResolvers<string>()
      const accepted = Promise.withResolvers<void>()
      const preferred = Promise.withResolvers<void>()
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

        if (message.type === "model-ready") return preferred.resolve()

        if (message.type === "bound") return accepted.resolve()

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
        const initialized = Promise.all([address.promise, accepted.promise])
        child.send({ type: "bind", binding }, (err) => {
          if (err) kill()
        })
        const [url] = await initialized

        const client = OpenCode.make({
          baseUrl: url,
          headers: { Authorization: "Basic " + Buffer.from("opencode:" + password).toString("base64") },
        })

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
        options.credential(url, password)

        return { status: "ready", localId: id, server }
      } catch (error) {
        kill()
        throw error
      } finally {
        clearTimeout(timer)
      }
    })()

    const entry = { ready, stop, revision }
    workers.set(id, entry)

    try {
      const result = await ready

      if (result.status !== "ready" && workers.get(id) === entry) workers.delete(id)

      return result
    } catch (error) {
      if (workers.get(id) === entry) workers.delete(id)
      throw error
    }
  }

  return { activate, endpoints: () => [...endpoints.values()] }
}
