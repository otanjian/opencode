import { expect } from "bun:test"
import { Effect } from "effect"
import path from "node:path"
import { it } from "./lib/effect"

for (const mode of ["success", "error", "denied", "retired-flag", "ordinary"]) {
  it.live(
    `server tools: ${mode}`,
    Effect.gen(function* () {
      const child = Bun.spawn([process.execPath, path.join(import.meta.dir, "fixture/rsm-server-tools.ts"), mode], {
        stdout: "pipe",
        stderr: "pipe",
      })
      const [stdout, stderr, code] = yield* Effect.promise(() =>
        Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text(), child.exited]),
      )
      expect({ code, stderr }).toEqual({ code: 0, stderr: "" })
      const result = JSON.parse(stdout)
      if (mode === "ordinary") {
        expect(result.names).not.toContain("sap_query")
        expect(result.calls).toEqual([])
        return
      }
      expect(result.names).toEqual(["sap_query"])
      expect(result.other._tag).toBe("Failure")
      expect(result.invalid._tag).toBe("Failure")
      expect(result.assertions).toEqual(["sap_query"])
      if (mode === "denied") {
        expect(result.calls).toEqual([])
        expect(result.executed._tag).toBe("Failure")
        return
      }
      expect(result.calls).toHaveLength(1)
      expect(result.calls[0]).toMatchObject({ tool_id: "binding-one", arguments: { tool: "payload" } })
      expect(result.executed._tag).toBe(mode === "error" ? "Failure" : "Success")
      if (mode === "success") expect(result.executed.value.output).toEqual({ count: 42 })
    }),
  )
}
