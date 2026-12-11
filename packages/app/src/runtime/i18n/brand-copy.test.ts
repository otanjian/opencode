import { describe, expect, test } from "bun:test"
import { Brand } from "@opencode/util/brand"
import { brandPluginCopy, brandProductValue } from "./brand-copy"

describe("brand copy", () => {
  test("replaces the product self-reference with a token the language runtime resolves", () => {
    expect(brandProductValue("settings.about.description", "OpenCode, the coding agent")).toBe(
      `${Brand.productToken}, the coding agent`,
    )
    expect(Brand.productToken).not.toBe("OpenCode")
  })

  test("leaves upstream services, providers and attribution untouched", () => {
    for (const [key, value] of [
      ["usage.section.go", "OpenCode Go"],
      ["usage.section.console", "OpenCode Console"],
      ["provider.connect.opencode.name", "OpenCode"],
      ["desktop.menu.documentation", "OpenCode Documentation"],
      ["settings.about.trademark", "OpenCode is a registered trademark of Anomaly Innovations, Inc."],
    ]) {
      expect(brandProductValue(key, value), key).toBe(value)
    }
  })

  test("brands a model dialog that describes the app's own free models", () => {
    expect(brandProductValue("dialog.model.unpaid.freeModels.title", "Free models provided by OpenCode")).toBe(
      `Free models provided by ${Brand.productToken}`,
    )
  })

  test("brands a plugin catalog value that names the app", () => {
    expect(brandPluginCopy({ "setup.mcp": "用 OpenCode 添加服务器" })).toEqual({
      "setup.mcp": "用 {{product}} 添加服务器",
    })
  })
})
