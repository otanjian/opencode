export * as CatalogPage from "./catalog-machine"

import type { RsmAgentCatalog } from "../../shared/ipc-rpc/rsm"

type Directory = Extract<RsmAgentCatalog, { status: "ready" }>

export type Page<T> = { readonly status: Directory["skills"]["status"]; readonly items: readonly T[] }

export type Result<T> = Page<T> | { status: "expired" }

export type State<T> =
  | { status: "idle" }
  | { status: "disposed" }
  | { status: "loading"; task: Promise<Result<T>>; page: Page<T> }
  | { status: "settled"; page: Page<T> }

type Event<T> =
  | { type: "start"; task: Promise<Result<T>> }
  | { type: "preview" | "finish"; task: Promise<Result<T>>; page: Page<T> }
  | { type: "dispose" }

export function transition<T>(state: State<T>, event: Event<T>): State<T> {
  if (state.status === "disposed") return state

  if (event.type === "dispose") return { status: "disposed" }

  if (event.type === "start") {
    if (state.status === "loading") return state

    const page: Page<T> =
      state.status === "settled" && state.page.status === "ready"
        ? { ...state.page, status: "refreshing" }
        : { status: "loading", items: [] }

    return { status: "loading", task: event.task, page }
  }

  if (state.status !== "loading" || state.task !== event.task) return state

  if (event.type === "preview") return { ...state, page: event.page }

  return { status: "settled", page: event.page }
}

export function snapshot<T>(state: State<T>): Page<T> {
  if (state.status === "idle") return { status: "loading", items: [] }

  if (state.status === "disposed") return { status: "failed", items: [] }

  return state.page
}

export function pending<T>(state: State<T>) {
  return state.status === "loading" ? state.task : undefined
}
