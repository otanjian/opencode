import type { RsmSapInput, RsmSapResult } from "@/runtime/platform/rsm"
import type { RsmSapErrorKey } from "@/runtime/rsm/account"

type Attempt = { attempt: symbol }

export type SapState =
  | { type: "idle" }
  | ({ type: "testing" } & Attempt)
  | { type: "tested"; result: RsmSapResult }
  | ({ type: "saving"; result?: RsmSapResult } & Attempt)
  | { type: "error"; key: RsmSapErrorKey }
  | { type: "disposed" }

export type SapEvent =
  | { type: "reset" }
  | { type: "dispose" }
  | ({ type: "test" | "save" } & Attempt)
  | ({ type: "tested"; result: RsmSapResult } & Attempt)
  | ({ type: "failed"; key: RsmSapErrorKey } & Attempt)
  | ({ type: "saved" } & Attempt)
  | { type: "changed"; result?: RsmSapResult }

export function transition(state: SapState, event: SapEvent): SapState {
  if (state.type === "disposed") return state

  if (event.type === "dispose") return { type: "disposed" }

  if (event.type === "reset") return { type: "idle" }

  if (event.type === "changed") return event.result ? { type: "tested", result: event.result } : { type: "idle" }

  if (state.type === "testing" || state.type === "saving") {
    if (event.attempt !== state.attempt) return state

    if (event.type === "failed") return { type: "error", key: event.key }

    if (event.type === "tested" && state.type === "testing") return { type: "tested", result: event.result }

    if (event.type === "saved" && state.type === "saving")
      return state.result ? { type: "tested", result: state.result } : { type: "idle" }

    return state
  }

  if (event.type === "test") return { type: "testing", attempt: event.attempt }

  if (event.type === "save")
    return { type: "saving", attempt: event.attempt, result: state.type === "tested" ? state.result : undefined }

  return state
}

export function view(state: SapState, id: RsmSapInput["gateway"]) {
  const result = state.type === "tested" ? state.result : undefined
  const success = result === "adt" || result === "pyrfc"
  const key = result === "adt" && id === "pyrfc" ? "adt" : success ? "success" : result

  return {
    testing: state.type === "testing",
    busy: state.type === "testing" || state.type === "saving" || state.type === "disposed",
    result,
    tone: success ? "success" : result || state.type === "error" ? "danger" : "muted",
    message: state.type === "error" ? state.key : key ? (`settings.account.sap.result.${key}` as const) : undefined,
  }
}
