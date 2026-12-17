import { expect, test } from "bun:test"
import { CatalogPage } from "./catalog-machine"

test("a late page completion cannot restore an earlier snapshot after retry or disposal", () => {
  const page = { status: "ready", items: ["a"] } as const
  const first = Promise.resolve(page)
  const second = Promise.resolve(page)
  const loading = CatalogPage.transition<string>({ status: "idle" }, { type: "start", task: first })
  const preview = CatalogPage.transition(loading, { type: "preview", task: first, page })
  expect(CatalogPage.snapshot(preview)).toEqual(page)
  expect(CatalogPage.transition(preview, { type: "start", task: second })).toBe(preview)

  const failed = CatalogPage.transition(preview, {
    type: "finish",
    task: first,
    page: { status: "failed", items: [] },
  })

  const retry = CatalogPage.transition(failed, { type: "start", task: second })
  expect(CatalogPage.snapshot(retry)).toEqual({ status: "loading", items: [] })
  expect(CatalogPage.transition(retry, { type: "finish", task: first, page })).toBe(retry)
  const disposed = CatalogPage.transition(retry, { type: "dispose" })
  expect(CatalogPage.pending(disposed)).toBeUndefined()
  expect(CatalogPage.transition(disposed, { type: "finish", task: second, page })).toBe(disposed)
})
