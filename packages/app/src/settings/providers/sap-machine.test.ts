import { expect, test } from "bun:test"
import { transition, view, type SapState } from "./sap-machine"

const idle: SapState = { type: "idle" }

test("editing a draft or changing credentials invalidates a pending connection result", () => {
  const attempt = Symbol()
  const checking = transition(idle, { type: "test", attempt })
  expect(view(checking, "abap").busy).toBe(true)
  expect(transition(checking, { type: "test", attempt: Symbol() })).toBe(checking)
  expect(transition(checking, { type: "save", attempt: Symbol() })).toBe(checking)
  const reset = transition(checking, { type: "reset" })
  const later = transition(reset, { type: "test", attempt: Symbol() })
  expect(transition(later, { type: "tested", attempt, result: "adt" })).toBe(later)
  const cancelled = transition(later, { type: "dispose" })
  expect(transition(cancelled, { type: "changed", result: "adt" })).toBe(cancelled)
})

test("a saved ADT result is only native success for ABAP, and editing it clears the status", () => {
  const attempt = Symbol()
  const tested = transition(transition(idle, { type: "test", attempt }), { type: "tested", attempt, result: "adt" })
  const active = transition(tested, { type: "save", attempt })
  const saved = transition(active, { type: "saved", attempt })
  expect(view(saved, "pyrfc").message).toBe("settings.account.sap.result.adt")
  expect(view(saved, "abap").message).toBe("settings.account.sap.result.success")
  expect(view(transition(saved, { type: "reset" }), "pyrfc").message).toBeUndefined()
  const error = transition(active, { type: "failed", attempt, key: "settings.account.sap.secureStorageUnavailable" })
  expect(view(error, "pyrfc")).toMatchObject({ busy: false, message: "settings.account.sap.secureStorageUnavailable" })
})

test.each(["failed", "timeout", "pyrfc"] as const)("a %s result releases the form for another test", (result) => {
  const attempt = Symbol()
  const next = transition(transition(idle, { type: "test", attempt }), { type: "tested", attempt, result })
  expect(view(next, "pyrfc").tone).toBe(result === "pyrfc" ? "success" : "danger")
  expect(view(transition(next, { type: "test", attempt: Symbol() }), "pyrfc").testing).toBe(true)
})
