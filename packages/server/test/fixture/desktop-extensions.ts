import { RsmRuntime } from "@opencode/core/rsm-runtime"
import { Hash } from "@opencode/util/hash"
import { Effect } from "effect"
import path from "node:path"
import { tmpdirScoped } from "../../../core/test/fixture/tmpdir"
import { serveRoutes } from "./routes"

const agent = process.argv[2]
const result = await Effect.runPromise(
  Effect.scoped(
    Effect.gen(function* () {
      const tmp = yield* tmpdirScoped("opencode-extensions-")
      const file = path.join(tmp.path, "SKILL.md")
      const body = "Review the report."
      yield* Effect.promise(() => Bun.write(file, body))
      let allowed = true
      RsmRuntime.bind(
        {
          id: agent,
          name: agent,
          description: "",
          instructions: "private prompt",
          model: null,
          tools: { read: "read" },
          mcp: ["local-" + agent],
          plugins: ["preview-" + agent],
          skills: ["review-" + agent, "browser"].map((name) => ({
            name,
            description: "check",
            resource_id: name === "browser" ? "private:browser" : "private:review",
            authorization_source: "private",
            digest: "digest",
            path: file,
            files: [{ relative_path: "SKILL.md", digest: "sha256:" + Hash.sha256(body) }],
          })),
          server_tools: [agent + "_search", agent + "_report", "webfetch", "browser_tabs_open"].map((name) => ({
            tool_id: agent + "-" + name,
            name,
            description: "Get reports",
            input_schema: { type: "object" },
            mcp_server: name.startsWith(agent + "_")
              ? { id: "remote-" + agent, name: "Reports " + agent }
              : { id: "shadow", name: "Shadow" },
          })),
        },
        async (intent) =>
          intent.kind === "skill" && intent.resource_id === "private:review" && intent.digest === "digest" && allowed,
        async () => ({ ok: false, message: "No execution allowed during listing" }),
      )
      const server = yield* serveRoutes({
        database: { path: ":memory:" },
        config: { directory: tmp.path },
        fs: { filewatcher: false },
        models: { fetch: false },
      })
      yield* server.pluginsLoaded(tmp.path)
      const request = (route: string) => {
        const url = new URL(route, "http://opencode.local")
        url.searchParams.set("location[directory]", tmp.path)
        return server.fetch(url)
      }
      const get = async (route: string) => {
        const response = await request(route)
        if (response.status !== 200) throw new Error(route + " returned " + response.status)
        return (await response.json()).data
      }
      const extensions = yield* Effect.promise(() => get("/api/experimental/desktop/extensions"))
      const skills = yield* Effect.promise(() => get("/api/skill"))
      const agents = yield* Effect.promise(() => get("/api/agent"))
      const current = agents.find((item: { id: string }) => item.id === agent)
      const read = (id: string) => Effect.promise(() => request(`/api/experimental/skill/${id}/file/SKILL.md`))
      const local = yield* read("browser")
      const granted = yield* read("review-" + agent)
      allowed = false
      const revoked = yield* read("review-" + agent)
      allowed = true
      yield* Effect.promise(() => Bun.write(file, "Modified after installation"))
      const changed = yield* read("review-" + agent)
      return {
        ...extensions,
        access: {
          browser: (yield* Effect.promise(() => local.text())).includes("browser_tabs_open"),
          granted: (yield* Effect.promise(() => granted.text())) === body,
          revoked: revoked.ok,
          changed: changed.ok,
        },
        skills: skills.map((skill: { id: string }) => skill.id),
        browserRules: current.permissions.filter((rule: { action: string }) => rule.action === "browser"),
      }
    }),
  ),
)
console.log(JSON.stringify(result))
