import { describe, expect, test } from "bun:test"
import { Brand } from "@opencode/util/brand"
import { formatNativeTemplate } from "./translations"

describe("native translations", () => {
  test("resolves the product even when the message has no other params", () => {
    expect(formatNativeTemplate("{{product}} menu")).toBe(`${Brand.name} menu`)
  })

  test("keeps unknown placeholders and formats the params it was given", () => {
    expect(formatNativeTemplate("{{product}} {{version}} {{missing}}", { version: 2 })).toBe(
      `${Brand.name} 2 {{missing}}`,
    )
  })
})
