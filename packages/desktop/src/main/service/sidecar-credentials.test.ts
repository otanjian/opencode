import { describe, expect, test } from "bun:test"
import { authorization, enterprise, pluginEndpoint, ready, rendererAuthorization } from "./sidecar-credentials"

const sidecar = { url: "http://127.0.0.1:4096", password: "secret" }

const expected = `Basic ${Buffer.from("opencode:secret").toString("base64")}`

describe("sidecar authorization", () => {
  test("adds the Basic credential only for the sidecar origin", () => {
    expect(authorization(sidecar, "http://127.0.0.1:4096/api/session?limit=1")).toBe(expected)
    expect(authorization(sidecar, "http://127.0.0.1:4097/api/session")).toBeUndefined()
    expect(authorization(sidecar, "http://localhost:4096/api/session")).toBeUndefined()
    expect(authorization(sidecar, "https://127.0.0.1:4096/api/session")).toBeUndefined()
    expect(authorization(sidecar, "not a url")).toBeUndefined()
    expect(authorization(undefined, "http://127.0.0.1:4096/api/session")).toBeUndefined()
    expect(authorization({ url: sidecar.url, password: null }, "http://127.0.0.1:4096/api/session")).toBeUndefined()
  })

  test("hands the renderer the origin only", () => {
    expect(ready(sidecar)).toEqual({ url: sidecar.url })
  })

  test("only the built-in browser receives the current engine's headers for a matching session endpoint", () => {
    const account = { id: "rsm-account", url: "http://127.0.0.1:4101" }
    const agent = { id: "rsm:agent", url: "http://127.0.0.1:4102" }

    enterprise(account.url, { id: account.id, password: "account" })
    enterprise(agent.url, { id: agent.id, password: "agent" })

    try {
      for (const [endpoint, password] of [
        [account, "account"],
        [agent, "agent"],
      ] as const) {
        const header = `Basic ${Buffer.from("opencode:" + password).toString("base64")}`
        expect(rendererAuthorization(endpoint.url + "/api/session")).toBe(header)
        expect(pluginEndpoint("browser", endpoint)).toEqual({
          ...endpoint,
          headers: { authorization: header },
          sameMachine: true,
        })
        expect(pluginEndpoint("other", endpoint).headers).toEqual({})
      }

      for (const endpoint of [
        { ...agent, url: account.url },
        { ...agent, url: agent.url + "/proxy" },
        { ...agent, url: "https://example.test" },
      ]) {
        expect(pluginEndpoint("browser", endpoint)).toMatchObject({ headers: {}, sameMachine: false })
      }

      expect(
        pluginEndpoint("browser", { id: "remote", url: "https://example.test", password: "secret" }),
      ).toMatchObject({ headers: { authorization: expected }, sameMachine: false })
      enterprise(account.url)
      expect(pluginEndpoint("browser", account).headers).toEqual({})
      expect(rendererAuthorization(account.url)).toBeUndefined()
      expect(pluginEndpoint("browser", agent).headers.authorization).toBeDefined()
    } finally {
      enterprise(account.url)
      enterprise(agent.url)
    }
  })
})
