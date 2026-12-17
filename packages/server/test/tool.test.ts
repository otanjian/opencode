import { expect } from "bun:test"
import path from "node:path"
import { Effect } from "effect"
import { tmpdir } from "../../core/test/fixture/tmpdir"
import { it } from "../../core/test/lib/effect"
import { serveRoutes } from "./fixture/routes"

it.live("lists the tools the location's registry holds, sorted by the name a call uses", () =>
  Effect.gen(function* () {
    const tmp = yield* Effect.acquireDisposable(Effect.promise(() => tmpdir("opencode-tool-endpoint-")))
    const server = yield* serveRoutes({
      database: { path: ":memory:" },
      config: { directory: tmp.path },
      fs: { filewatcher: false },
      models: { fetch: false },
    })

    yield* server.pluginsLoaded(tmp.path)
    const url = new URL("/api/experimental/desktop/extensions", "http://opencode.local")
    url.searchParams.set("location[directory]", tmp.path)
    const response = yield* Effect.promise(() => server.fetch(url))

    expect(response.status).toBe(200)
    const body: unknown = yield* Effect.promise(() => response.json())
    if (!isRecord(body) || !isRecord(body.data) || !Array.isArray(body.data.tools))
      throw new Error("Expected a tool list response")
    expect(body.data.binding).toBeUndefined()
    expect(body.data.tools.every((tool) => isRecord(tool) && !("source" in tool))).toBeTrue()
    const tools = body.data.tools.map((tool) => {
      if (!isRecord(tool) || typeof tool["id"] !== "string") throw new Error("Expected a tool summary")
      return { id: tool["id"], name: tool["name"], description: tool["description"] }
    })

    // Local tools need no configuration, so the list answers on a location that declared nothing.
    expect(tools.some((tool) => tool.id === "read")).toBeTrue()
    expect(tools.map((tool) => tool.id)).toEqual(tools.map((tool) => tool.id).toSorted())
    expect(tools.every((tool) => typeof tool.name === "string" && tool.description !== "")).toBeTrue()
    expect(new Set(tools.map((tool) => tool.id)).size).toBe(tools.length)
  }),
)

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

it.live("each agent keeps the local registry and adds only its own authorized extensions", () =>
  Effect.gen(function* () {
    for (const agent of ["audit", "finance"]) {
      const child = Bun.spawn([process.execPath, path.join(import.meta.dir, "fixture/desktop-extensions.ts"), agent], {
        stdout: "pipe",
        stderr: "pipe",
      })
      const [stdout, stderr, code] = yield* Effect.promise(() =>
        Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text(), child.exited]),
      )
      expect({ code, stderr }).toEqual({ code: 0, stderr: "" })
      const result = JSON.parse(stdout.trim().split("\n").at(-1) ?? "")
      expect(result.binding).toEqual({
        agent,
        skills: [{ name: "review-" + agent, id: "private:review", source: "private" }],
        plugins: ["preview-" + agent],
        localMcp: ["local-" + agent],
        mcp: [{ id: "remote-" + agent, name: "Reports " + agent }],
      })
      for (const id of [
        "read",
        "edit",
        "glob",
        "grep",
        "patch",
        "shell",
        "skill",
        "write",
        "browser_tabs_open",
        "webfetch",
      ])
        expect(result.tools).toContainEqual(expect.objectContaining({ id, source: "local" }))
      expect(
        result.tools
          .filter((tool: { source: string }) => tool.source === "server")
          .map((tool: { id: string }) => tool.id),
      ).toEqual([agent + "_report", agent + "_search"])
      expect(result.skills.filter((id: string) => id === "browser")).toEqual(["browser"])
      expect(result.tools.filter((tool: { id: string }) => tool.id === "browser_tabs_open")).toHaveLength(1)
      expect(result.skills).toContain("review-" + agent)
      expect(result.access).toEqual({ browser: true, granted: true, revoked: false, changed: false })
      expect(result.browserRules.at(-1)).toEqual({ action: "browser", resource: "*", effect: "deny" })
      expect(stdout).not.toContain("private prompt")
      expect(stdout).not.toContain("SKILL.md")
      expect(stdout).not.toContain("input_schema")
      expect(stdout).not.toContain(agent === "audit" ? "finance_search" : "audit_search")
    }
  }),
)
