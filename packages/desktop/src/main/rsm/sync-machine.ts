import type { RsmSync } from "@opencode/schema/rsm-sync"

export type Target = { origin: string; user_id: string; tenant_id: string; token: string }

type Progress = {
  attempt: number
  target: Target
  pending: number
  opened: readonly string[]
  failures: number
  lastSuccess?: number
}

export type State =
  | { status: "stopped"; attempt: number }
  | (Progress & { status: "waiting"; retryAt: number })
  | (Progress & { status: "syncing" })
  | (Progress & { status: "failed"; failure: RsmSync.Failure; retryAt?: number })

export type Event =
  | { type: "connect"; target: Target }
  | { type: "stop" }
  | { type: "poll"; now: number }
  | { type: "done"; attempt: number; pending: number; opened: readonly string[]; now: number; lastSuccess?: number }
  | {
      type: "failed"
      attempt: number
      pending: number
      opened: readonly string[]
      failure: RsmSync.Failure
      now: number
      retryAfter?: number
      lastSuccess?: number
    }

export function transition(state: State, event: Event): State {
  if (event.type === "stop") return { status: "stopped", attempt: state.attempt + 1 }

  if (event.type === "connect")
    return {
      status: "waiting",
      attempt: state.attempt + 1,
      target: event.target,
      pending: 0,
      opened: [],
      failures: 0,
      retryAt: 0,
    }

  if (state.status === "stopped") return state

  if (event.type === "poll") {
    if (
      (state.status !== "waiting" && state.status !== "failed") ||
      state.retryAt === undefined ||
      state.retryAt > event.now
    )
      return state

    return {
      status: "syncing",
      attempt: state.attempt,
      target: state.target,
      pending: state.pending,
      opened: state.opened,
      failures: state.failures,
      lastSuccess: state.lastSuccess,
    }
  }

  if (state.status !== "syncing" || event.attempt !== state.attempt) return state

  const progress = {
    attempt: state.attempt,
    target: state.target,
    pending: event.pending,
    opened: event.opened,
    lastSuccess: event.lastSuccess ?? state.lastSuccess,
  }

  if (event.type === "done") return { ...progress, status: "waiting", failures: 0, retryAt: event.now + 5000 }

  return {
    ...progress,
    status: "failed",
    failures: state.failures + 1,
    failure: event.failure,
    retryAt:
      event.failure === "network" || event.failure === "limited"
        ? event.now + Math.max(event.retryAfter ?? 0, Math.min(300_000, 5000 * 2 ** Math.min(state.failures, 6)))
        : undefined,
  }
}

export function view(state: State): RsmSync.Status {
  if (state.status === "stopped") return { status: "stopped", pending: 0 }

  return {
    status: state.status,
    pending: state.pending,
    lastSuccess: state.lastSuccess,
    failure: state.status === "failed" ? state.failure : undefined,
  }
}

export const scheduled = (state: State) =>
  state.status === "waiting" || state.status === "failed" ? state.retryAt : undefined
