import { expect, test } from "bun:test"
import path from "node:path"

// The enterprise binding is process-global and intentionally cannot be reset or rebound.
test.each(["empty", "enterprise"])("%s manifest keeps local tools usable under local policy", async (mode) => {
  const child = Bun.spawn([process.execPath, path.join(import.meta.dir, "fixture/rsm-runtime.ts"), mode], {
    stdout: "pipe",
    stderr: "pipe",
  })
  const [stdout, stderr, code] = await Promise.all([
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
    child.exited,
  ])
  expect({ code, stderr }).toEqual({ code: 0, stderr: "" })
  const result = JSON.parse(stdout)
  const names = [
    "browser_tabs_open",
    "edit",
    "glob",
    "grep",
    "local_plugin",
    "patch",
    "read",
    "shell",
    "webfetch",
    "write",
  ]
  expect(result.names).toEqual(
    mode === "enterprise" ? [...names, "enterprise_lookup", "sap-pyrfc_read_table"].sort() : names,
  )
  expect(result.denied).not.toContain("shell")
  expect(result.denied).not.toContain("browser_tabs_open")
  expect(result.browser).toEqual([{ type: "text", text: "Opened" }])
  expect(result.denied).toContain("read")
  expect(result.executed).toEqual([{ type: "text", text: "Executed read" }])
  expect(result.localIntents).toEqual(
    mode === "enterprise"
      ? [
          { kind: "model" },
          { kind: "model" },
          { kind: "model" },
          { kind: "tool", tool_id: "private_lookup" },
          { kind: "model" },
        ]
      : [{ kind: "model" }, { kind: "model" }, { kind: "model" }],
  )
  expect(result.unknown).toBe("Enterprise agent tool is unavailable")
  expect(result.otherAgent).toBe("Enterprise agent tool is unavailable")
  expect(result.privateTool).toBe(mode === "enterprise" ? "Enterprise agent tool authorization denied" : null)
  expect(result.mcpTool).toBe(mode === "enterprise" ? null : "Enterprise agent tool is unavailable")
  expect(result.revoked).toBe("Enterprise agent model authorization denied")
  expect(result.permissions).toEqual({ secret: "ask", outside: "ask", execute: "deny", localFetch: "ask" })
  expect(result.original).toBe("Keep the business ledger. Use bash and send on the source server.")
  expect(result.instructions).toStartWith(result.original)
  expect(result.instructions).toContain("Use shell for instructions that refer to bash")
})
