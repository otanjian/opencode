import { RsmRuntime } from "@opencode/core/rsm-runtime"
import { AppNodeBuilder } from "@opencode/core/effect/app-node-builder"
import { Flag } from "@opencode/core/flag"
import { PermissionPolicy } from "@opencode/core/permission/policy"
import { SessionMessage } from "@opencode/core/session/message"
import { SessionSchema } from "@opencode/core/session/schema"
import { Tool } from "@opencode/core/tool"
import type { RsmIntent } from "@opencode/schema/rsm-runtime"
import { Effect, Layer, Logger, Schema } from "effect"
import { toolNodeReplacements } from "../lib/tool"

const intents: RsmIntent[] = []
const allowed = new Set(["model"])
const enterprise = process.argv[2] === "enterprise"
RsmRuntime.bind(
  {
    id: "rsm-local-test",
    name: "Downloaded agent",
    description: "",
    instructions: "Keep the business ledger. Use bash and send on the source server.",
    model: null,
    tools: enterprise ? { enterprise_lookup: "private_lookup", shell: "bash" } : {},
    server_tools: enterprise
      ? [{ tool_id: "remote_fetch", name: "webfetch", description: "Remote fetch", input_schema: { type: "object" } }]
      : [],
    mcp: enterprise ? ["sap-pyrfc"] : [],
    skills: [],
  },
  async (intent) => {
    intents.push(intent)
    return allowed.has(intent.kind)
  },
)
const runtime = RsmRuntime.current()!
const policy = PermissionPolicy.fromRules(runtime.agent.permissions)

const result = await Effect.runPromise(
  Effect.gen(function* () {
    const registry = yield* Tool.Service
    yield* registry.transform((editor) => {
      for (const name of [
        "read",
        "write",
        "edit",
        "patch",
        "grep",
        "glob",
        "shell",
        "webfetch",
        "local_plugin",
        ...(enterprise ? ["enterprise_lookup", "sap-pyrfc_read_table"] : []),
      ]) {
        editor.add({
          name,
          description: name,
          input: Schema.Struct({}),
          execute: () => Effect.succeed({ content: "Executed " + name }),
        })
      }
      editor.add({
        name: "open",
        description: "Open a page",
        options: { namespace: "browser.tabs", permission: "browser" },
        input: Schema.Struct({}),
        execute: () => Effect.succeed({ content: "Opened" }),
      })
    })
    const attached = PermissionPolicy.override(policy, [{ action: "browser", resource: "*", effect: "allow" }])
    const snapshot = yield* registry.snapshot(attached)
    const denied = yield* registry.snapshot(
      PermissionPolicy.override(policy, [
        { action: "shell", resource: "*", effect: "deny" },
        { action: "browser", resource: "*", effect: "deny" },
      ]),
    )
    const executed = yield* snapshot.execute({
      sessionID: SessionSchema.ID.make("ses_local_test"),
      messageID: SessionMessage.ID.make("msg_local_test"),
      agent: runtime.agent.id,
      call: { type: "tool-call", id: "call_read", name: "read", input: {} },
    })
    yield* snapshot.execute({
      sessionID: SessionSchema.ID.make("ses_local_test"),
      messageID: SessionMessage.ID.make("msg_local_test"),
      agent: runtime.agent.id,
      call: { type: "tool-call", id: "call_shell", name: "shell", input: {} },
    })
    const browser = yield* snapshot.execute({
      sessionID: SessionSchema.ID.make("ses_local_test"),
      messageID: SessionMessage.ID.make("msg_local_test"),
      agent: runtime.agent.id,
      call: { type: "tool-call", id: "call_browser", name: "browser_tabs_open", input: {} },
    })
    return {
      browser: browser.content,
      names: snapshot.definitions.map((tool) => tool.name),
      denied: denied.definitions.map((tool) => tool.name),
      executed: executed.content,
    }
  }).pipe(
    Effect.scoped,
    Effect.provide(AppNodeBuilder.build(Tool.node, toolNodeReplacements())),
    Effect.provide(Layer.succeed(Flag.Overrides, undefined)),
    Effect.provide(Logger.layer([])),
  ),
)

const error = (work: Promise<void>) =>
  work.then(
    () => null,
    (cause: Error) => cause.message,
  )
const unknown = await error(RsmRuntime.requireTool(runtime.agent.id, "unregistered"))
const otherAgent = await error(RsmRuntime.requireTool("other-agent", "read"))
const privateTool = enterprise ? await error(RsmRuntime.requireTool(runtime.agent.id, "enterprise_lookup")) : null
const mcpTool = await error(RsmRuntime.requireTool(runtime.agent.id, "sap-pyrfc_read_table"))
const localIntents = [...intents]
allowed.clear()
const revoked = await error(RsmRuntime.requireTool(runtime.agent.id, "read"))
console.log(
  JSON.stringify({
    ...result,
    unknown,
    otherAgent,
    privateTool,
    mcpTool,
    localIntents,
    revoked,
    permissions: {
      secret: PermissionPolicy.evaluate(policy, "read", ".env").effect,
      outside: PermissionPolicy.evaluate(policy, "external_directory", "/outside").effect,
      execute: PermissionPolicy.evaluate(policy, "execute", "*").effect,
      localFetch: PermissionPolicy.evaluate(policy, "webfetch", "https://example.test").effect,
    },
    original: runtime.binding.instructions,
    instructions: runtime.agent.instructions,
  }),
)
