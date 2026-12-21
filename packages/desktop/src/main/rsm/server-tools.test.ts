import { expect, test } from "bun:test"
import { Schema } from "effect"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"
import { RuntimeManifest, callServerTool, readSkillPackage } from "./client"
import { createDesktopRuntime } from "./runtime"

const definition = {
  tool_id: "mcp_sap_query",
  name: "mcp_sap_query",
  description: "Read SAP data",
  execution: "server",
  compatibility: "supported",
  required: true,
  input_schema: { type: "object", properties: { tool: { type: "string" } }, required: ["tool"] },
}

const manifest = {
  protocol_version: 1,
  instance_id: "instance",
  tenant_id: "tenant",
  agent_id: "sap",
  manifest_revision: "revision",
  name: "SAP",
  description: "",
  instructions: "",
  model_preference: null,
  tools: [definition],
  skills: [],
  requirements: { tools_enumerated: true, withheld_skills: [], invalid_skills: [] },
  compatibility: { executable: true, reason: "", unsupported: [] },
}

test("manifest decoding preserves the authorized server tool schema", () => {
  expect(Schema.decodeUnknownSync(RuntimeManifest)(manifest).tools[0]).toEqual(definition)
})

test.each([
  {
    name: "mixed local and server tools",
    tools: [definition, { tool_id: "bash", execution: "local", compatibility: "supported", required: true }],
    flags: undefined,
    status: "ready",
  },
  {
    name: "old local manifest",
    tools: [{ tool_id: "bash", execution: "local", compatibility: "supported", required: true }],
    flags: "-rsm_server_tools",
    status: "ready",
  },
  {
    name: "required server tool ignores the retired flag",
    tools: [definition],
    flags: "-rsm_server_tools",
    status: "ready",
  },
  {
    name: "optional server tool ignores the retired flag",
    tools: [{ ...definition, required: false }],
    flags: "-rsm_server_tools",
    status: "ready",
  },
  {
    name: "unknown required server capability",
    tools: [{ ...definition, compatibility: "unsupported" }],
    flags: undefined,
    status: "incompatible",
  },
  { name: "local name collision", tools: [{ ...definition, name: "bash" }], flags: undefined, status: "incompatible" },
  {
    name: "an optional server tool cannot replace a local adapter or prevent startup",
    tools: [{ ...definition, name: "shell", required: false }],
    flags: undefined,
    status: "ready",
  },
  {
    name: "duplicate server name",
    tools: [definition, { ...definition, tool_id: "another-binding" }],
    flags: undefined,
    status: "incompatible",
  },
])("runtime compatibility: $name", async (item) => {
  const root = await mkdtemp(path.join(tmpdir(), "rsm-tool-compatibility-"))
  const previous = process.env.OPENCODE_FLAGS
  const previousChannel = process.env.OPENCODE_CHANNEL
  const reachedLauncher = new Error("Reached the local session launcher")
  process.env.OPENCODE_CHANNEL = "latest"

  if (item.flags === undefined) delete process.env.OPENCODE_FLAGS

  if (item.flags !== undefined) process.env.OPENCODE_FLAGS = item.flags

  const runtime = createDesktopRuntime({
    root,
    home: root,
    // A live local SAP gateway must not replace or relax a server tool's manifest requirements.
    mcp: () => ({ "sap-pyrfc": { type: "remote", url: "http://127.0.0.1:8200/mcp", codemode: false } }),
    command: async () => {
      throw reachedLauncher
    },
    credential: () => {},
    changed: () => {},
  })

  try {
    const result = runtime.activate(
      { action: "launch", origin: "https://example.test", userId: "member", tenantId: "tenant", id: "sap" },
      Schema.decodeUnknownSync(RuntimeManifest)({ ...manifest, tools: item.tools }),
      new AbortController().signal,
      async () => true,
      async () => {
        throw new Error("no skills to download")
      },
      async () => {
        throw new Error("unexpected call before launch")
      },
    )

    if (item.status === "ready") {
      await expect(result).rejects.toBe(reachedLauncher)

      return
    }

    expect((await result).status).toBe(item.status)
  } finally {
    if (previous === undefined) delete process.env.OPENCODE_FLAGS

    if (previous !== undefined) process.env.OPENCODE_FLAGS = previous

    if (previousChannel === undefined) delete process.env.OPENCODE_CHANNEL

    if (previousChannel !== undefined) process.env.OPENCODE_CHANNEL = previousChannel
    runtime.dispose()
    await rm(root, { recursive: true, force: true })
  }
})

test("a skill download preserves manifest-changed instead of reporting incompatibility", async () => {
  const server = Bun.serve({ port: 0, fetch: () => Response.json({ code: "manifest_changed" }, { status: 409 }) })

  try {
    await expect(
      readSkillPackage(
        { origin: server.url.origin, id: "sap", userId: "member", tenantId: "tenant", action: "install" },
        "token",
        Schema.decodeUnknownSync(RuntimeManifest)(manifest),
        {
          resource_id: "private:test",
          name: "test",
          description: "",
          digest: "sha256:test",
          entrypoint: "SKILL.md",
          resources: [],
          required: true,
          platform: "posix",
          dependencies: [],
          missing_dependencies: [],
        },
        new AbortController().signal,
      ),
    ).rejects.toMatchObject({ status: "changed" })
  } finally {
    await server.stop(true)
  }
})

test.each([200, 401, 403, 409, 502, 504, 302])("server tool HTTP %s is never replayed", async (status) => {
  const received: unknown[] = []

  const server = Bun.serve({
    port: 0,
    async fetch(request) {
      expect(new URL(request.url).pathname).toBe("/api/experimental/desktop-tools/call")
      expect(request.headers.get("Authorization")).toBe("Bearer test-native-token")
      expect(request.headers.get("X-Tenant-ID")).toBe("tenant")
      const body = await request.json()
      received.push(body)

      return Response.json(
        {
          status: "success",
          data: {
            ...body,
            result: { content: [{ type: "text", text: "42" }], structuredContent: { count: 42 }, isError: false },
          },
        },
        { status, headers: status === 302 ? { Location: "/replay" } : {} },
      )
    },
  })

  try {
    const result = await callServerTool(
      { origin: server.url.origin, id: "sap", userId: "member", tenantId: "tenant", action: "launch" },
      "test-native-token",
      Schema.decodeUnknownSync(RuntimeManifest)(manifest),
      { tool_id: definition.tool_id, arguments: { tool: "business-data" }, call_id: "call-one" },
      new AbortController().signal,
    )

    expect(result.ok).toBe(status === 200)

    if (result.ok) expect(result.result.structuredContent).toEqual({ count: 42 })
    expect(received).toEqual([
      {
        agent_id: "sap",
        manifest_revision: "revision",
        skills: [],
        platform: process.platform === "win32" ? "win32" : "posix",
        tool_id: definition.tool_id,
        arguments: { tool: "business-data" },
        call_id: "call-one",
      },
    ])
  } finally {
    await server.stop(true)
  }
})

test.each(["agent_id", "manifest_revision", "tool_id", "call_id"])(
  "a mismatched %s response is discarded",
  async (field) => {
    const server = Bun.serve({
      port: 0,
      async fetch(request) {
        return Response.json({
          status: "success",
          data: { ...(await request.json()), [field]: "another-call", result: { content: [], isError: false } },
        })
      },
    })

    try {
      const result = await callServerTool(
        { origin: server.url.origin, id: "sap", userId: "member", tenantId: "tenant", action: "launch" },
        "token",
        Schema.decodeUnknownSync(RuntimeManifest)(manifest),
        { tool_id: definition.tool_id, arguments: {}, call_id: "call-one" },
        new AbortController().signal,
      )

      expect(result.ok).toBe(false)
    } finally {
      await server.stop(true)
    }
  },
)
