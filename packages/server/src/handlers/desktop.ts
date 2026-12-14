import { RsmRuntime } from "@opencode/core/rsm-runtime"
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
        const binding = RsmRuntime.current()?.binding
        const remote = new Map(binding?.server_tools?.map((tool) => [tool.name, tool]))
        const connections = new Map<string, { id: string; name: string }>()
        const tools = (yield* registry.list())
          .filter((tool) => RsmRuntime.allowsTool(tool.id))
          .map((tool) => {
            const summary = {
              id: tool.id,
              name: tool.name,
              description: tool.description,
              namespace: tool.options?.namespace,
            }
            if (!binding) return summary
            const server = remote.get(tool.id)
            if (server?.mcp_server) connections.set(server.mcp_server.id, server.mcp_server)
            return { ...summary, source: server ? ("server" as const) : ("local" as const) }
          })
          .toSorted((a, b) => a.id.localeCompare(b.id))
        if (!binding) return { tools }

        return {
          tools,
          binding: {
            agent: binding.id,
            skills: binding.skills.map((skill) => ({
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
