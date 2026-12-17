import { RsmRuntime } from "@opencode/core/rsm-runtime"
import { Skill } from "@opencode/core/skill"
import { Tool } from "@opencode/core/tool"
import { Effect } from "effect"
import { HttpApiBuilder } from "effect/http-api"
import { Api } from "../api"
import { response } from "../location"

export const DesktopHandler = HttpApiBuilder.group(Api, "server.desktop", (handlers) =>
  handlers.handle("desktop.extensions", () =>
    response(
      Effect.gen(function* () {
        const registry = yield* Tool.Service
        const runtime = RsmRuntime.current()
        const connections = new Map<string, { id: string; name: string }>()
        const tools = (yield* registry.list())
          .map((tool) => {
            const summary = {
              id: tool.id,
              name: tool.name,
              description: tool.description,
              namespace: tool.options?.namespace,
            }
            if (!runtime) return summary
            const server = runtime.proxies.get(tool.execute)
            if (server?.mcp_server) connections.set(server.mcp_server.id, server.mcp_server)
            return { ...summary, source: server ? ("server" as const) : ("local" as const) }
          })
          .toSorted((a, b) => a.id.localeCompare(b.id))
        if (!runtime) return { tools }
        const binding = runtime.binding
        const skills = yield* Skill.Service
        const active = new Set((yield* skills.list()).filter(Skill.isDistributed).map((skill) => skill.id))

        return {
          tools,
          binding: {
            agent: binding.id,
            skills: binding.skills
              .filter((skill) => active.has(Skill.ID.make(skill.name)))
              .map((skill) => ({
                id: skill.resource_id,
                name: skill.name,
                source: skill.authorization_source ?? "agent",
              })),
            plugins: [...new Set(binding.plugins ?? [])],
            localMcp: binding.mcp ?? [],
            mcp: [...connections.values()],
          },
        }
      }),
    ),
  ),
)
