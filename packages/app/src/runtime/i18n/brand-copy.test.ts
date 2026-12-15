import { describe, expect, test } from "bun:test"
import { fileURLToPath } from "node:url"
import { Brand } from "@opencode/util/brand"
import { brandPluginCopy, brandProductCopy, brandProductValue } from "./brand-copy"
import { DESKTOP_NATIVE_LOCALES } from "./desktop-native"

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
      ["desktop.cli.installed.message", "Use the 'opencode' command"],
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

  test("keeps product copy separate from commands, service names and legal notices in every locale", async () => {
    const upstream = new Set([
      "command.provider.connect.description",
      "command.usage.view.description",
      "provider.connect.opencode.name",
      "provider.connect.opencode.freeName",
      "provider.connect.console.start.title",
      "provider.connect.console.start.description",
      "provider.connect.console.start.signIn",
      "provider.connect.console.serviceKeyDescription",
      "provider.connect.console.key.label",
      "provider.connect.console.connected",
      "provider.connect.remote.description",
      "settings.about.website",
      "settings.about.trademark",
      "settings.extensions.console.replaced",
      "usage.section.go",
      "usage.section.console",
      "usage.go.meter.label",
      "usage.signedOut.title",
      "usage.signedOut.body",
      "ui.sessionTurn.goLimit.title",
      "ui.sessionTurn.goLimit.lineReset",
      "dialog.usageExceeded.freeTier.description",
    ])

    const commands = new Map([
      ["desktop.cli.installed.message", /\bopencode2?\b/g],
      ["settings.extensions.manageConfig", /opencode\.json/g],
      ["settings.plugins.parts.note", /opencode\.json/g],
      ["server.connect.password.hint", /opencode service get password/g],
      ["server.connect.link.invalid", /opencode pair/g],
      ["server.connect.link.expired", /opencode pair/g],
      ["server.connect.link.legacy", /opencode pair/g],
      ["server.connect.scan.description", /opencode pair/g],
      ["server.connect.scan.invalid", /opencode pair/g],
    ])

    const hits: string[] = []

    for (const locale of DESKTOP_NATIVE_LOCALES) {
      const app = await import(`./${locale}`)
      const ui = await import(`@opencode/ui/i18n/${locale}`)
      const messages: Record<string, string> = brandProductCopy({ ...app.dict, ...ui.dict })

      for (const [key, value] of Object.entries(messages)) {
        if (upstream.has(key)) continue

        const command = commands.get(key)
        const text = command ? value.replace(command, "") : value

        if (/open[\s_-]*code/i.test(text)) hits.push(`${locale}:${key}`)
      }
    }

    expect(hits).toEqual([])
  })

  test("brands the shipped plugin catalogs without rewriting diagnostic environment variables", async () => {
    const root = new URL("../../../../gui-plugins/src/", import.meta.url)
    const hits: string[] = []
    const files = new Bun.Glob("*/i18n/*.ts").scanSync({ cwd: fileURLToPath(root), absolute: true })
    const catalogs = [...files]
    expect(catalogs.length).toBeGreaterThan(0)

    for (const file of catalogs) {
      const source = await import(file)
      const messages: Record<string, string> = brandPluginCopy(source.default)

      for (const [key, value] of Object.entries(messages)) {
        const text = key === "memory.tipEnv" ? value.replace("OPENCODE_DESKTOP_MEMORY_LOG", "") : value

        if (/open[\s_-]*code/i.test(text)) hits.push(`${file}:${key}`)
      }
    }

    expect(hits).toEqual([])
  })
})
