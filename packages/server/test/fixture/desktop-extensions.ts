import { RsmRuntime } from "@opencode/core/rsm-runtime"
import { Effect } from "effect"
import path from "node:path"
import { tmpdirScoped } from "../../../core/test/fixture/tmpdir"
import { serveRoutes } from "./routes"

const agent = process.argv[2]
const result = await Effect.runPromise(
  Effect.scoped(
    Effect.gen(function* () {
      const tmp = yield* tmpdirScoped("opencode-extensions-")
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
          skills: [
            {
              name: "review-" + agent,
              description: "check",
              resource_id: "private:review",
              authorization_source: "private",
              digest: "digest",
              path: path.join(tmp.path, "SKILL.md"),
              files: [{ relative_path: "SKILL.md", digest: "test" }],
            },
          ],
          server_tools: ["search", "report"].map((name) => ({
            tool_id: agent + "-" + name,
            name: agent + "_" + name,
            description: "Get reports",
            input_schema: { type: "object" },
            mcp_server: { id: "remote-" + agent, name: "Reports " + agent },
          })),
        },
        async () => true,
        async () => ({ ok: false, message: "No execution allowed during listing" }),
      )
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
      if (response.status !== 200) throw new Error("Extension endpoint returned " + response.status)
      return yield* Effect.promise(() => response.json())
    }),
  ),
)
console.log(JSON.stringify(result.data))
