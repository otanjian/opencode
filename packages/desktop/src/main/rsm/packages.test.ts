import { expect, test } from "bun:test"
import { createHash } from "node:crypto"
import { mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"
import { installSkill } from "./packages"
import { createDesktopRuntime, managedDocument } from "./runtime"
import { ConfigNormalize } from "../../../../core/src/config/normalize"

function fixture(paths = ["SKILL.md", "scripts/example.txt"]) {
  const digest = (text: string) => "sha256:" + createHash("sha256").update(text).digest("hex")

  const entries = paths.map((relative_path) => ({
    relative_path,
    size: 4,
    digest: digest("demo"),
    body_base64: Buffer.from("demo").toString("base64"),
  }))

  const resources = entries.map(({ relative_path, size, digest }) => ({ relative_path, size, digest }))

  const skill = {
    name: "sample",
    entrypoint: "SKILL.md",
    description: "Example",
    resource_id: "local:sample",
    required: true,
    platform: process.platform === "win32" ? "win32" : "posix",
    dependencies: [],
    missing_dependencies: [],
    resources,
    digest: digest(
      [...resources]
        .sort((a, b) => Buffer.compare(Buffer.from(a.relative_path), Buffer.from(b.relative_path)))
        .map((file) => file.relative_path + "\0" + file.digest + "\0" + file.size + "\x01")
        .join(""),
    ),
  }

  return {
    skill,
    pkg: {
      agent_id: "example",
      manifest_revision: "v1",
      resource_id: skill.resource_id,
      digest: skill.digest,
      platform: skill.platform,
      resources,
      entries,
    },
  }
}

test("a verified skill is reused after restart and a changed copy is repaired", async () => {
  const temp = await mkdtemp(path.join(tmpdir(), "rdai-package-"))
  const root = path.join(temp, "packages")
  const { skill, pkg } = fixture()

  try {
    const first = await installSkill(root, skill, async () => pkg)

    const cached = await installSkill(root, skill, async () => {
      throw new Error("unexpected download")
    })

    expect(cached.path).toBe(first.path)
    const pool = path.join(temp, ".rdai", "skills")

    const migrated = await installSkill(
      pool,
      { ...skill, authorization_source: "shared" },
      async () => {
        throw new Error("a verified legacy copy already exists")
      },
      root,
    )

    expect(migrated.path).toStartWith(pool)
    expect(await readFile(migrated.path, "utf8")).toBe("demo")
    await writeFile(first.path, "edit")
    await installSkill(root, skill, async () => pkg)
    expect(await readFile(first.path, "utf8")).toBe("demo")
  } finally {
    await rm(temp, { recursive: true, force: true })
  }
})

test("incomplete or ambiguous packages never activate", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "rdai-package-"))

  try {
    for (const paths of [
      ["SKILL.md", "../outside"],
      ["SKILL.md", "skill.md"],
      ["SKILL.md", "a:b"],
    ]) {
      const { skill, pkg } = fixture(paths)
      await expect(installSkill(root, skill, async () => pkg)).rejects.toThrow()
    }

    const { skill, pkg } = fixture()
    await expect(installSkill(root, skill, async () => ({ ...pkg, entries: pkg.entries.slice(1) }))).rejects.toThrow()
    await expect(
      installSkill(root, skill, async () => ({
        ...pkg,
        entries: pkg.entries.map((f) => ({ ...f, body_base64: "eA==" })),
      })),
    ).rejects.toThrow()
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test("opening a skill agent does not look up environment names or Python modules as executables", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "rdai-role-skills-"))
  const { skill, pkg } = fixture()
  const reachedLauncher = new Error("Reached the local session launcher")

  const runtime = createDesktopRuntime({
    root,
    home: root,
    command: () => Promise.reject(reachedLauncher),
    credential: () => {},
    changed: () => {},
  })

  try {
    const downloads: string[] = []

    const activate = (action: "install" | "launch") =>
      runtime.activate(
        { action, origin: "https://example.test", userId: "member", tenantId: "team", id: "example" },
        {
          protocol_version: 1,
          instance_id: "instance",
          tenant_id: "team",
          agent_id: "example",
          manifest_revision: "v1",
          name: "Example",
          description: "",
          instructions: "Summarize",
          model_preference: null,
          tools: [],
          skills: [{ ...skill, dependencies: ["OPENAI_API_KEY", "xlsxwriter"] }],
          requirements: { tools_enumerated: true, withheld_skills: [], invalid_skills: [] },
          compatibility: { executable: true, reason: "", unsupported: [] },
        },
        new AbortController().signal,
        async () => true,
        async () => {
          downloads.push(action)

          return pkg
        },
        async () => ({ ok: false, message: "no tools" }),
      )

    expect(await activate("launch")).toEqual({ status: "changed" })
    expect((await activate("install")).status).toBe("ready")
    await expect(activate("launch")).rejects.toBe(reachedLauncher)
    expect(downloads).toEqual(["install"])
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test.each([
  ["bash", true],
  ["shell", true],
  ["apply_patch", true],
  ["enterprise_search", false],
] as const)("required tool %s is checked against local adapters", async (tool, compatible) => {
  const root = await mkdtemp(path.join(tmpdir(), "rdai-local-tools-"))
  const reachedLauncher = new Error("Reached the local session launcher")

  const runtime = createDesktopRuntime({
    root,
    home: root,
    command: () => Promise.reject(reachedLauncher),
    credential: () => {},
    changed: () => {},
  })

  try {
    const result = runtime.activate(
      { action: "launch", origin: "https://example.test", userId: "member", tenantId: "team", id: "example" },
      {
        protocol_version: 1,
        instance_id: "instance",
        tenant_id: "team",
        agent_id: "example",
        manifest_revision: "v1",
        name: "Example",
        description: "",
        instructions: "Read local files",
        model_preference: null,
        tools: [{ tool_id: tool, execution: "local", compatibility: "supported", required: true }],
        skills: [],
        requirements: { tools_enumerated: true, withheld_skills: [], invalid_skills: [] },
        compatibility: { executable: true, reason: "", unsupported: [] },
      },
      new AbortController().signal,
      async () => true,
      async () => {
        throw new Error("unexpected skill download")
      },
      async () => ({ ok: false, message: "no tools" }),
    )

    if (compatible) {
      await expect(result).rejects.toBe(reachedLauncher)

      return
    }

    expect(await result).toEqual({ status: "incompatible" })
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test("the managed runtime document carries the model metadata and never the key", () => {
  const document = managedDocument({
    protocol_version: 1,
    instance_id: "instance-1",
    user_id: "user-1",
    tenant_id: "tenant-a",
    provider: {
      id: "deepseek",
      name: "DeepSeek",
      protocol: "deepseek",
      base_url: "https://api.deepseek.example/v1",
    },
    model: {
      id: "deepseek-chat",
      name: "DeepSeek Chat",
      capabilities: { tools: false, input: ["text", "image"], output: ["text"], temperature: false },
      limits: { context: 65536, output: 8192 },
    },
    api_key: "sk-synthetic-desktop-model-key",
  })

  expect(document.model).toBe("rsm/deepseek-chat")
  expect(document.providers.rsm.package).toBe("@opencode/ai/providers/deepseek")
  expect(document.providers.rsm.settings).toEqual({ baseURL: "https://api.deepseek.example/v1" })
  expect(document.providers.rsm.models["deepseek-chat"]).toEqual({
    name: "DeepSeek Chat",
    capabilities: { tools: false, input: ["text", "image"], output: ["text"], temperature: false },
    limit: { context: 65536, output: 8192 },
  })
  expect(JSON.stringify(document)).not.toContain("sk-synthetic-desktop-model-key")
  expect(ConfigNormalize.normalize(document)).toMatchObject({
    type: "normalized",
    diagnostics: [],
    encoded: {
      providers: {
        rsm: {
          package: "@opencode/ai/providers/deepseek",
          settings: { baseURL: "https://api.deepseek.example/v1" },
          models: {
            "deepseek-chat": {
              capabilities: { tools: false, input: ["text", "image"], output: ["text"], temperature: false },
            },
          },
        },
      },
    },
  })
})

test("agent startup adds MCP defaults without replacing local extensions or disabled servers", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "rdai-local-mcp-"))
  const reachedLauncher = new Error("Reached the local session launcher")
  const server = { type: "remote", url: "http://127.0.0.1:8200/mcp", codemode: false }
  let url = server.url
  let available = true

  const runtime = createDesktopRuntime({
    root,
    home: root,
    command: () => Promise.reject(reachedLauncher),
    credential: () => {},
    changed: () => {},
    mcp: (manifest) =>
      available && manifest.agent_id === "sap-assistant"
        ? { "sap-pyrfc": { type: "remote", url, codemode: false } }
        : undefined,
  })

  try {
    const launch = () =>
      runtime.activate(
        { action: "launch", origin: "https://example.test", userId: "member", tenantId: "team", id: "example" },
        {
          protocol_version: 1,
          instance_id: "instance",
          tenant_id: "team",
          agent_id: "sap-assistant",
          manifest_revision: "v1",
          name: "SAP 智能普通助手",
          description: "",
          instructions: "Call SAP",
          model_preference: null,
          tools: [],
          skills: [],
          requirements: { tools_enumerated: true, withheld_skills: [], invalid_skills: [] },
          compatibility: { executable: true, reason: "", unsupported: [] },
        },
        new AbortController().signal,
        async () => true,
        async () => {
          throw new Error("unexpected skill download")
        },
        async () => ({ ok: false, message: "no tools" }),
      )

    await expect(launch()).rejects.toBe(reachedLauncher)

    const [document] = await Array.fromAsync(new Bun.Glob("**/config/opencode.json").scan({ cwd: root }))

    const file = path.join(root, document)
    expect(await Bun.file(file).json()).toMatchObject({
      mcp: { servers: { "sap-pyrfc": server } },
    })

    const local = {
      plugins: ["local-preview"],
      tools: { shell: false },
      skills: { paths: ["./local-skills"] },
      mcp: { servers: { playwright: { type: "local", command: ["local-browser"] } } },
    }

    await writeFile(file, JSON.stringify(local))
    await expect(launch()).rejects.toBe(reachedLauncher)
    expect(await Bun.file(file).json()).toMatchObject({
      ...local,
      mcp: { servers: { ...local.mcp.servers, "sap-pyrfc": server } },
    })

    url = "http://127.0.0.1:8201/mcp"
    await expect(launch()).rejects.toBe(reachedLauncher)
    expect(await Bun.file(file).json()).toMatchObject({
      ...local,
      mcp: { servers: { ...local.mcp.servers, "sap-pyrfc": { ...server, url } } },
    })

    available = false
    await expect(launch()).rejects.toBe(reachedLauncher)
    expect((await Bun.file(file).json()).mcp).toEqual(local.mcp)
    available = true
    await expect(launch()).rejects.toBe(reachedLauncher)

    const custom = {
      ...local,
      mcp: { servers: { ...local.mcp.servers, "sap-pyrfc": { ...server, url: "http://localhost:3000/custom" } } },
    }

    await writeFile(file, JSON.stringify(custom))
    await expect(launch()).rejects.toBe(reachedLauncher)
    expect((await Bun.file(file).json()).mcp).toEqual(custom.mcp)

    const disabled = { ...local, mcp: { servers: { ...local.mcp.servers, "sap-pyrfc": { enabled: false } } } }

    await writeFile(file, JSON.stringify(disabled))
    await expect(launch()).rejects.toBe(reachedLauncher)
    expect(await Bun.file(file).json()).toMatchObject(disabled)

    const legacy = { ...local, mcp: { "sap-pyrfc": { enabled: false } } }

    await writeFile(file, JSON.stringify(legacy))
    await expect(launch()).rejects.toBe(reachedLauncher)
    expect((await Bun.file(file).json()).mcp).toEqual(legacy.mcp)

    await writeFile(file, '{"plugins":[')
    await expect(launch()).rejects.toBe(reachedLauncher)
    expect(await Bun.file(file).text()).toBe('{"plugins":[')
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test("the first public skill goes to an identity pool and same-name private skills stay with their agents", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "rdai-scope-"))
  const shared = fixture()
  const own = fixture(["SKILL.md"])
  const legacy = fixture(["SKILL.md", "legacy"])
  const downloads: string[] = []

  const runtime = createDesktopRuntime({
    root,
    home: root,
    command: async () => {
      throw new Error("must not start")
    },
    credential: () => {},
    changed: () => {},
  })

  const install = (id: string, tenantId = "team", userId = "member", instance = "instance") =>
    runtime.activate(
      { action: "install", origin: "https://example.test", userId, tenantId, id },
      {
        protocol_version: 1,
        instance_id: instance,
        tenant_id: tenantId,
        agent_id: id,
        manifest_revision: "v1",
        name: id,
        description: "",
        instructions: "",
        model_preference: null,
        tools: [],
        skills: [
          { ...shared.skill, authorization_source: "shared" },
          { ...own.skill, name: "own", resource_id: "private:own", authorization_source: "private" },
          { ...legacy.skill, name: "legacy", resource_id: "local:legacy" },
        ],
        requirements: { tools_enumerated: true, withheld_skills: [], invalid_skills: [] },
        compatibility: { executable: true, reason: "", unsupported: [] },
      },
      new AbortController().signal,
      async () => true,
      async (skill) => {
        downloads.push(skill.resource_id)

        const pkg = new Map([
          ["private:own", own.pkg],
          ["local:legacy", legacy.pkg],
          ["local:sample", shared.pkg],
        ]).get(skill.resource_id)

        if (!pkg) throw new Error("unexpected skill")

        return { ...pkg, agent_id: id, resource_id: skill.resource_id }
      },
      async () => ({ ok: false, message: "no tools" }),
    )

  // On Windows Glob.scan omits the deeper private packages once the path exceeds 260 characters.
  const files = async (pattern: string) => {
    const glob = new Bun.Glob(pattern)
    const entries = await readdir(root, { recursive: true })
    const found = entries.filter((file) => glob.match(file.split(path.sep).join("/")))

    for (const file of found) expect(await readFile(path.join(root, file), "utf8")).toBe("demo")

    return found
  }

  try {
    expect(await install("one")).toMatchObject({ status: "ready" })
    expect(await files("*/.rdai/skills/*/SKILL.md")).toHaveLength(1)
    expect(await files("*/*/packages/*/SKILL.md")).toHaveLength(2)
    expect(await install("two")).toMatchObject({ status: "ready" })
    expect(downloads).toEqual(["local:sample", "private:own", "local:legacy", "private:own", "local:legacy"])
    expect(await files("*/.rdai/skills/*/SKILL.md")).toHaveLength(1)
    expect(await files("*/*/packages/*/SKILL.md")).toHaveLength(4)
    await install("one", "other")
    await install("one", "team", "other")
    await install("one", "team", "member", "other")
    expect(await files("*/.rdai/skills/*/SKILL.md")).toHaveLength(4)
    expect(await files(".rdai/skills/*/SKILL.md")).toHaveLength(0)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})
