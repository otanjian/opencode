export * as AgentAccess from "./agent-access"

import type { RsmIntent } from "@opencode/schema/rsm-runtime"
import type { RsmAgentResult, RsmStatus } from "../../shared/ipc-rpc/rsm"
import type { RuntimeManifest } from "./client"

export type Grant =
  | { readonly status: "ready"; readonly manifest: RuntimeManifest; readonly usable: ReadonlySet<string> }
  | Exclude<RsmAgentResult, { status: "ready" }>

export type State =
  | { readonly status: "idle" }
  | { readonly status: "loading"; readonly attempt: number }
  | { readonly status: "ready"; readonly attempt: number; readonly grants: ReadonlyMap<string, Grant> }

type Event =
  | { readonly type: "reset" }
  | { readonly type: "load"; readonly attempt: number }
  | { readonly type: "loaded"; readonly attempt: number; readonly grants: ReadonlyMap<string, Grant> }
  | { readonly type: "installed"; readonly attempt: number; readonly id: string; readonly grant: Grant }

export function transition(state: State, event: Event): State {
  if (event.type === "reset") return { status: "idle" }

  if (event.type === "load") return { status: "loading", attempt: event.attempt }

  if (state.status === "idle" || state.attempt !== event.attempt) return state

  if (event.type === "loaded")
    return state.status === "loading" ? { status: "ready", attempt: event.attempt, grants: event.grants } : state

  if (state.status !== "ready") return state

  return { ...state, grants: new Map(state.grants).set(event.id, event.grant) }
}

export function grant(state: State, id: string) {
  return state.status === "ready" ? state.grants.get(id) : undefined
}

export function allows(state: State, binding: RuntimeManifest, intent: RsmIntent) {
  const current = grant(state, binding.agent_id)

  if (current?.status !== "ready") return false
  const manifest = current.manifest

  if (
    !manifest.compatibility.executable ||
    manifest.instance_id !== binding.instance_id ||
    manifest.tenant_id !== binding.tenant_id ||
    manifest.manifest_revision !== binding.manifest_revision
  )
    return false

  if (intent.kind === "model") return true

  if (intent.kind === "tool")
    return manifest.tools.some(
      (tool) => tool.tool_id === intent.tool_id && tool.execution === "local" && tool.compatibility === "supported",
    )

  return (
    current.usable.has(intent.resource_id) &&
    manifest.skills.some((skill) => skill.resource_id === intent.resource_id && skill.digest === intent.digest)
  )
}

export function snapshot(state: State): RsmStatus["launchPermissions"] {
  if (state.status !== "ready") return

  return [...state.grants].map(([id, grant]) => ({ id, status: grant.status }))
}
