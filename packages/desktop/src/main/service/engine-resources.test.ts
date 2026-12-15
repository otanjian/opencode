import { expect, test } from "bun:test"
import { mkdtemp, readFile, rm, stat, symlink, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"
import { engineFiles } from "../../shared/engine-files"
import { engineEnvironment, stageCompanions } from "./engine-resources"

test("a reused desktop stage starts the matching PTY and adds a product identity without changing user config", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "rdai-engine-"))
  const previous = process.env.OPENCODE_CONFIG_CONTENT
  const override = process.env.OPENCODE_PTY_BIN
  const files = engineFiles(process.platform)
  const directory = path.join(root, "cli", "1.0.0-arm64")
  const engine = path.join(directory, files.engine)
  const pty = path.join(directory, files.pty)

  try {
    delete process.env.OPENCODE_CONFIG_CONTENT
    delete process.env.OPENCODE_PTY_BIN
    await writeFile(path.join(root, files.pty), "signed binary")
    await writeFile(path.join(root, files.identity), "RDAI")
    await stageCompanions(root, directory)
    const env = engineEnvironment(engine)
    expect(env.OPENCODE_PTY_BIN).toBe(pty)
    expect(env.OPENCODE_CONFIG_CONTENT).toBe(JSON.stringify({ instructions: [path.join(directory, files.identity)] }))
    expect(await readFile(path.join(directory, files.identity), "utf8")).toBe("RDAI")
    expect(engineEnvironment("bun")).toEqual({})
    expect(engineEnvironment(path.join(directory, files.development))).toEqual({})
    expect(engineEnvironment(path.join(root, "opencode"))).toEqual({})
    process.env.OPENCODE_CONFIG_CONTENT = '{"instructions":["custom.md"]}'
    expect(engineEnvironment(engine)).toEqual({ OPENCODE_PTY_BIN: pty })
    process.env.OPENCODE_PTY_BIN = "/custom/pty"
    expect(engineEnvironment(engine)).toEqual({})
    await writeFile(pty, "broken binary")
    await stageCompanions(root, directory)
    expect(await readFile(pty, "utf8")).toBe("signed binary")

    if (process.platform === "win32") return

    expect((await stat(directory)).mode & 0o777).toBe(0o700)
    expect((await stat(pty)).mode & 0o777).toBe(0o700)
    expect((await stat(path.join(directory, files.identity))).mode & 0o777).toBe(0o600)
    await rm(pty)
    await symlink(path.join(root, files.pty), pty)
    await expect(stageCompanions(root, directory)).rejects.toThrow("Unsafe desktop resource")
  } finally {
    if (previous === undefined) delete process.env.OPENCODE_CONFIG_CONTENT
    else process.env.OPENCODE_CONFIG_CONTENT = previous

    if (override === undefined) delete process.env.OPENCODE_PTY_BIN
    else process.env.OPENCODE_PTY_BIN = override
    await rm(root, { recursive: true, force: true })
  }
})

test.each(["pty", "identity"] as const)("will not reuse a staged %s if the bundled file is empty", async (key) => {
  const root = await mkdtemp(path.join(tmpdir(), "rdai-engine-"))
  const files = engineFiles(process.platform)
  const directory = path.join(root, "cli", "1.0.0-x64")

  try {
    await writeFile(path.join(root, files.pty), "binary")
    await writeFile(path.join(root, files.identity), "RDAI")
    await stageCompanions(root, directory)
    await writeFile(path.join(root, files[key]), "")
    await expect(stageCompanions(root, directory)).rejects.toThrow("Empty desktop resource")
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})
