export * as RsmRuntime from "./rsm-runtime.js"

import type { RsmBinding, RsmIntent } from "@opencode/schema/rsm-runtime"
import { Agent } from "@opencode/schema/agent"
import { Schema } from "effect"
import { Model } from "@opencode/schema/model"

// A dedicated service is bound once, before it listens or resumes durable work.
type Bound = { binding: RsmBinding; agent: Agent.Info; authorize: (intent: RsmIntent) => Promise<boolean> }
let runtime: Bound | undefined

export function bind(binding: RsmBinding, authorize: Bound["authorize"]) {
  if (runtime) throw new Error("Enterprise service is already bound")
  const agent = Agent.Info.default(Agent.ID.make(binding.id))
  runtime = {
    binding,
    authorize,
    agent: {
      ...agent,
      name: Agent.Name.make(binding.name),
      description: binding.description,
      instructions: binding.instructions,
      model: binding.model ? Model.Ref.parse(binding.model) : undefined,
      permissions: [
        { action: "*", resource: "*", effect: "deny" },
        ...Object.keys(binding.tools).map((action) => ({ action, resource: "*", effect: "allow" as const })),
        ...binding.skills.map((skill) => ({ action: "skill", resource: skill.name, effect: "allow" as const })),
        ...agent.permissions.slice(1).filter((rule) => Object.hasOwn(binding.tools, rule.action)),
      ],
    },
  }
}

export const current = () => runtime

export function setModel(model: string) {
  if (!runtime) throw new Error("Missing enterprise binding")
  runtime.agent = { ...runtime.agent, model: Model.Ref.parse(model) }
}

export async function requireModel(agent?: string) {
  if (runtime && (runtime.agent.id !== agent || !(await runtime.authorize({ kind: "model" }))))
    throw new Error("Enterprise agent model authorization denied")
}

const isSkillRequest = Schema.is(Schema.Struct({ id: Schema.String }))

export async function requireTool(agent: string, name: string, input?: unknown) {
  if (!runtime) return
  const remote = runtime.binding.tools[name]
  if (runtime.agent.id !== agent) throw new Error("Enterprise agent tool is unavailable")
  // The bound Skill service authorizes the resource ID and digest when it reads the instructions or a file.
  if (name === "skill" && !remote && isSkillRequest(input)) {
    if (runtime.binding.skills.some((skill) => skill.name === input.id)) return
    throw new Error("Enterprise skill authorization denied")
  }
  if (!Object.hasOwn(runtime.binding.tools, name)) throw new Error("Enterprise agent tool is unavailable")
  if (!(await runtime.authorize({ kind: "tool", tool_id: remote })))
    throw new Error("Enterprise agent tool authorization denied")
}
