import type { RsmAgentResult } from "@/runtime/platform/rsm"

type Failure = Exclude<RsmAgentResult["status"], "ready"> | "project"

export type CardState =
  | { status: "idle" | "busy"; installed: boolean }
  | { status: "failed"; installed: boolean; reason: Failure }

type Event = { type: "start" | "done" } | { type: "failed"; reason: Failure }

export function transition(state: CardState, event: Event): CardState {
  if (event.type === "start") return state.status === "busy" ? state : { status: "busy", installed: state.installed }

  if (state.status !== "busy") return state

  if (event.type === "failed") return { status: "failed", installed: state.installed, reason: event.reason }

  return { status: "idle", installed: true }
}

export function cardView(state: CardState, permission?: RsmAgentResult["status"]) {
  const error = state.status === "failed" ? state.reason : permission === "ready" ? undefined : permission

  const reinstall = state.installed && (error === "changed" || error === "missing")

  return {
    reinstall,
    installed: state.installed,
    busy: state.status === "busy",
    error,
  }
}

export const agentActionError = {
  expired: "settings.account.failure.session-expired",
  forbidden: "agentsTools.catalog.denied",
  failed: "agentsTools.catalog.actionFailed",
  missing: "agentsTools.catalog.missing",
  changed: "agentsTools.catalog.changed",
  unavailable: "agentsTools.catalog.unavailable",
  "runtime-missing": "agentsTools.catalog.runtimeUnavailable",
  incompatible: "agentsTools.catalog.incompatible",
  "model-unavailable": "agentsTools.catalog.modelUnavailable",
  project: "agentsTools.catalog.project",
} as const
