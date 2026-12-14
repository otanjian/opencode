import { AppNodeBuilder } from "@opencode/core/effect/app-node-builder"
import { Flag } from "@opencode/core/flag"
import { Permission } from "@opencode/core/permission"
import { PermissionPolicy } from "@opencode/core/permission/policy"
import { RsmRuntime } from "@opencode/core/rsm-runtime"
import { SessionMessage } from "@opencode/core/session/message"
import { SessionSchema } from "@opencode/core/session/schema"
import { Tool } from "@opencode/core/tool"
import { RsmTool } from "@opencode/core/tool/rsm"
import { ToolOutput } from "@opencode/core/tool-output"
import type { RsmToolCall } from "@opencode/schema/rsm-runtime"
import { Agent } from "@opencode/schema/agent"
import { LayerNode } from "@opencode/util/effect/layer-node"
import { Effect, Layer, Logger } from "effect"
import { permissionLayer } from "../lib/permission"
import { toolNodeReplacements } from "../lib/tool"

const mode = process.argv[2]
const calls: RsmToolCall[] = []
const assertions: string[] = []
if (mode !== "ordinary")
  RsmRuntime.bind(
    {
      id: "sap-agent",
      name: "SAP",
      description: "",
      instructions: "",
      model: null,
      tools: {},
      skills: [],
      server_tools: [
        {
          tool_id: "binding-one",
          name: "sap_query",
          description: "Count orders",
          input_schema: {
            type: "object",
            properties: { tool: { type: "string" } },
            required: ["tool"],
            additionalProperties: false,
          },
        },
      ],
    },
    async () => {
      throw new Error("server tools must not separately authorize")
    },
    async (call) => {
      calls.push(call)
      return {
        ok: true,
        result: {
          content: [{ type: "text", text: "42" }],
          structuredContent: { count: 42 },
          isError: mode === "error",
        },
      }
    },
  )

const result = await Effect.runPromise(
  Effect.gen(function* () {
    const tools = yield* Tool.Service
    const bound = RsmRuntime.current()
    const snapshot = yield* tools.snapshot(bound ? PermissionPolicy.fromRules(bound.agent.permissions) : undefined)
    if (!snapshot.definitions.some((tool) => tool.name === "sap_query"))
      return { names: snapshot.definitions.map((tool) => tool.name) }
    const execute = (agent: string, input: unknown) =>
      snapshot
        .execute({
          sessionID: SessionSchema.ID.make("ses_server_tools"),
          messageID: SessionMessage.ID.make("msg_server_tools"),
          agent: Agent.ID.make(agent),
          call: { type: "tool-call", id: "call_sap", name: "sap_query", input },
        })
        .pipe(Effect.result)
    const other = yield* execute("another-agent", { tool: "payload" })
    const invalid = yield* execute("sap-agent", { tool: 42 })
    const executed = yield* execute("sap-agent", { tool: "payload" })
    return { names: snapshot.definitions.map((item) => item.name), other, invalid, executed }
  }).pipe(
    Effect.scoped,
    Effect.provide(
      AppNodeBuilder.build(LayerNode.group([RsmTool.node, Tool.node]), [
        ...toolNodeReplacements(
          permissionLayer({
            assert: (request) => {
              assertions.push(request.action)
              return mode === "denied"
                ? Effect.fail(
                    new Permission.BlockedError({
                      rules: [],
                      permission: request.action,
                      resources: request.resources,
                    }),
                  )
                : Effect.void
            },
          }),
        ),
        Flag.node.replace(
          Flag.testLayer([], {
            app: { channel: "latest" },
            overrides: mode === "retired-flag" ? "-rsm_server_tools" : undefined,
          }),
        ),
        ToolOutput.node.replace(Layer.mock(ToolOutput.Service, {})),
      ]),
    ),
    Effect.provide(Logger.layer([])),
  ),
)
console.log(JSON.stringify({ ...result, calls, assertions }))
