import { expect, test } from "bun:test"
import { createHash } from "node:crypto"
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"
import { installSkill } from "./packages"
import { createDesktopRuntime } from "./runtime"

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
  const root = await mkdtemp(path.join(tmpdir(), "rdai-package-"))
  const { skill, pkg } = fixture()

  try {
    const first = await installSkill(root, skill, async () => pkg)

    const cached = await installSkill(root, skill, async () => {
      throw new Error("unexpected download")
    })

    expect(cached.path).toBe(first.path)
    await writeFile(first.path, "edit")
    await installSkill(root, skill, async () => pkg)
    expect(await readFile(first.path, "utf8")).toBe("demo")
  } finally {
    await rm(root, { recursive: true, force: true })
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
        instructions: "Summarize",
        model_preference: null,
        tools: [],
        skills: [{ ...skill, dependencies: ["OPENAI_API_KEY", "xlsxwriter"] }],
        requirements: { tools_enumerated: true, withheld_skills: [], invalid_skills: [] },
        compatibility: { executable: true, reason: "", unsupported: [] },
      },
      new AbortController().signal,
      async () => true,
      async () => pkg,
    )

    await expect(result).rejects.toBe(reachedLauncher)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})
