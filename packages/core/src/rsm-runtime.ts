export * as RsmRuntime from "./rsm-runtime.js"

import {
  RsmLocalTools,
  type RsmBinding,
  type RsmIntent,
  type RsmServerTool,
  type RsmToolCall,
  type RsmToolReply,
} from "@opencode/schema/rsm-runtime"
import { Agent } from "@opencode/schema/agent"
import { RsmModel } from "@opencode/schema/rsm-model"
import { Model } from "@opencode/schema/model"
import type { Tool } from "@opencode/schema/tool"

// A dedicated service is bound once, before it listens or resumes durable work.
type Bound = {
  binding: RsmBinding
  agent: Agent.Info
  authorize: (intent: RsmIntent) => Promise<boolean>
  call?: (call: RsmToolCall) => Promise<RsmToolReply>
  proxies: WeakMap<Tool.Execute, RsmServerTool>
}
let runtime: Bound | undefined

/**
 * The managed default model of this process, including its real key.
 *
 * It lives here and nowhere else: not in Config, the credential database, an event or a log line. A refresh replaces
 * the reference, so the next model construction reads the new endpoint and key together while running requests keep
 * the snapshot they already took. The account service keeps this without a binding; enterprise services share it.
 */
let managed: RsmModel.Managed | undefined

// MCP tools are registered as `<server namespace>_<tool>`, the registry's effective name. A bound server owns that
// prefix, which is how a local MCP tool reaches the agent without being listed in the server's tool catalog.
const mcpPrefix = (server: string) => server.replace(/[^a-zA-Z0-9_-]/g, "_") + "_"
const boundMcp = (name: string) => (runtime?.binding.mcp ?? []).some((server) => name.startsWith(mcpPrefix(server)))

// A local tool with the same name must not inherit the server proxy's approval.
export const serverResource = (name: string) => "rsm:server:" + name

export function bind(binding: RsmBinding, authorize: Bound["authorize"], call?: Bound["call"]) {
  if (runtime) throw new Error("Enterprise service is already bound")
  const agent = Agent.Info.default(Agent.ID.make(binding.id))
  const tools = [...new Set([...RsmLocalTools, ...Object.keys(binding.tools)])]
  const mcp = (binding.mcp ?? []).map((server) => mcpPrefix(server) + "*")
  runtime = {
    binding,
    authorize,
    call,
    proxies: new WeakMap(),
    agent: {
      ...agent,
      name: Agent.Name.make(binding.name),
      description: binding.description,
      instructions: [
        binding.instructions,
        "## Local desktop execution",
        "Keep the business role and workflow above. Adapt their execution to the current local environment and the actual tool definitions supplied with this request.",
        "Use the current environment block for the working directory and operating system. Relative business files belong in that workspace. Paths, runtimes, credentials, shared directories, and publishing URLs from the source server are not evidence that those resources exist on this computer.",
        "Local file and shell tools follow the user's local permissions. Enterprise skills and proprietary resources still require enterprise authorization. Only use tools actually present in this request; report a missing capability instead of inventing a tool call.",
        "Use shell for instructions that refer to bash, with the parameters from the shell tool definition. Use the provided tool-call interface; writing DSML, XML, or a command in an assistant message does not execute it.",
        "Check required runtimes and libraries on this machine before using them. Dependency names in downloaded instructions are requirements, not proof of installation. Use an isolated local environment for dependencies when installation is authorized.",
        "For spreadsheet attachments, use an available workbook parser through the local tools. The read tool is not an Excel parser, and listing a file or checking its type does not read its worksheets. Report success only after a tool returns the requested content.",
        "Tools such as send and server-side publishing are available only if explicitly supplied. Return local artifact paths when no publishing or delivery tool is available, and do not claim a local file was published to a server URL.",
      ].join("\n\n"),
      model: binding.model ? Model.Ref.parse(binding.model) : undefined,
      permissions: [
        // Locally installed extensions keep their own permission checks. The binding only
        // preapproves the actions it knows, never arbitrary new plugin or MCP actions.
        { action: "*", resource: "*", effect: "ask" },
        ...tools.map((action) => ({ action, resource: "*", effect: "allow" as const })),
        ...(binding.server_tools ?? []).map((tool) => ({
          action: tool.name,
          resource: serverResource(tool.name),
          effect: "allow" as const,
        })),
        ...mcp.map((action) => ({ action, resource: "*", effect: "allow" as const })),
        { action: "execute", resource: "*", effect: "deny" },
        { action: "external_directory", resource: "*", effect: "ask" },
        ...binding.skills.map((skill) => ({ action: "skill", resource: skill.name, effect: "allow" as const })),
        ...agent.permissions.slice(1).filter((rule) => tools.includes(rule.action)),
      ],
    },
  }
}

export const current = () => runtime

/** The active managed default model, or undefined when this process holds no credential for one. */
export const managedModel = () => managed

/** Replaces or releases the managed snapshot. `null` releases it without ending the service. */
export function setManagedModel(config: RsmModel.Managed | null) {
  managed = config ?? undefined
}

export function setModel(model: string) {
  if (!runtime) throw new Error("Missing enterprise binding")
  runtime.agent = { ...runtime.agent, model: Model.Ref.parse(model) }
}

export async function requireModel(agent?: string) {
  if (runtime && (runtime.agent.id !== agent || !(await runtime.authorize({ kind: "model" }))))
    throw new Error("Enterprise agent model authorization denied")
}

export async function requireTool(agent: string, name: string, registered?: Tool.Execute) {
  if (!runtime) return
  if (runtime.agent.id !== agent) throw new Error("Enterprise agent tool is unavailable")
  // The server call reauthorizes the fixed manifest and binding in the same request as execution.
  if (registered && runtime.proxies.get(registered)?.name === name) return
  const remote = Object.hasOwn(runtime.binding.tools, name) ? runtime.binding.tools[name] : undefined
  // A registered local tool needs the agent's current grant. Skill reads also check the package ID and digest.
  if (RsmLocalTools.some((tool) => tool === name) || boundMcp(name) || (registered && !remote))
    return requireModel(agent)
  if (!remote) throw new Error("Enterprise agent tool is unavailable")
  if (!(await runtime.authorize({ kind: "tool", tool_id: remote })))
    throw new Error("Enterprise agent tool authorization denied")
}
