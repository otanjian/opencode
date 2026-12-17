export * as RsmTool from "./rsm.js"

import { ToolFailure } from "@opencode/ai/effect"
import { makeLocationNode } from "@opencode/util/effect/app-node"
import { isRecord } from "@opencode/util/record"
import { Context, Effect, Layer } from "effect"
import { toCallToolResult } from "../mcp/result.js"
import { Permission } from "../permission.js"
import { RsmRuntime } from "../rsm-runtime.js"
import { Tool } from "../tool.js"
import { ToolOutput } from "../tool-output.js"
import { McpTool } from "./mcp.js"

export class Service extends Context.Service<Service, {}>()("@opencode/RsmTool") {}

export const layer = Layer.effect(
  Service,
  Effect.gen(function* () {
    const tools = yield* Tool.Service
    const permission = yield* Permission.Service
    const output = yield* ToolOutput.Service
    const bound = RsmRuntime.current()
    if (!bound?.call) return {}
    const call = bound.call
    yield* tools.transform((editor) => {
      for (const tool of bound.binding.server_tools ?? []) {
        if (editor.get(tool.name)) continue
        const resource = RsmRuntime.serverResource(tool.name)
        editor.add({
          name: tool.name,
          description: tool.description,
          input: tool.input_schema,
          output: tool.output_schema ?? {},
          options: { codemode: false },
          execute: (input, context) =>
            Effect.gen(function* () {
              const args = input ?? {}
              if (!isRecord(args))
                return yield* new ToolFailure({ message: "Expected server tool arguments to be an object." })
              yield* permission.assert({
                action: tool.name,
                resources: [resource],
                save: [resource],
                metadata: { input },
                ...Permission.invocation(context),
              })
              const reply = yield* Effect.tryPromise({
                try: () =>
                  call({
                    tool_id: tool.tool_id,
                    arguments: args,
                    call_id: context.id,
                  }),
                catch: () =>
                  new ToolFailure({
                    message: "Server tool disconnected; result unknown. Do not replay automatically.",
                  }),
              })
              if (!reply.ok) return yield* new ToolFailure({ message: reply.message })
              const result = toCallToolResult(reply.result)
              if (result.isError)
                return yield* new ToolFailure({
                  message:
                    result.content.flatMap((part) => (part.type === "text" ? [part.text] : [])).join("\n") ||
                    "Server MCP tool returned an error",
                })
              const content = yield* Effect.forEach(result.content, (part) => McpTool.toContent(part, output))
              return {
                output:
                  result.structured ?? content.flatMap((part) => (part.type === "text" ? [part.text] : [])).join("\n"),
                content,
              }
            }).pipe(
              Effect.mapError((error) =>
                error instanceof ToolFailure ? error : new ToolFailure({ message: error.message, error }),
              ),
            ),
        })
        const proxy = editor.get(tool.name)
        if (proxy) bound.proxies.set(proxy.execute, tool)
      }
    })
    return {}
  }),
)

export const node = makeLocationNode({
  service: Service,
  layer,
  deps: [Tool.node, Permission.node, ToolOutput.node],
})
