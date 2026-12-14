import { createHash, randomUUID } from "node:crypto"
import { lstat, mkdir, mkdtemp, readFile, readdir, rename, rm, writeFile } from "node:fs/promises"
import path from "node:path"
import type { RuntimeManifest, SkillPackage } from "./client"

const sha = (body: Buffer | string) => "sha256:" + createHash("sha256").update(body).digest("hex")

type Skill = Pick<
  RuntimeManifest["skills"][number],
  "name" | "description" | "resource_id" | "digest" | "resources" | "entrypoint" | "platform" | "authorization_source"
>

type Download = () => Promise<Pick<SkillPackage, "entries" | "resources">>

// Login, a manual install and a second agent can resolve the same public digest concurrently.
const writes = new Map<string, Promise<void>>()

export async function installSkill(root: string, skill: Skill, download: Download, previous?: string) {
  const key = path.join(root, skill.digest)
  const write = (writes.get(key) ?? Promise.resolve()).then(() => install(root, skill, download, previous))

  const done = write.then(
    () => {},
    () => {},
  )

  writes.set(key, done)

  try {
    return await write
  } finally {
    if (writes.get(key) === done) writes.delete(key)
  }
}

async function install(root: string, skill: Skill, download: Download, previous?: string) {
  const resources = skill.resources

  if (
    resources.length > 10000 ||
    resources.some((file) => file.size < 0) ||
    resources.reduce((sum, file) => sum + file.size, 0) > 268435456 ||
    !resources.some((file) => file.relative_path === "SKILL.md") ||
    skill.entrypoint !== "SKILL.md"
  )
    throw new Error("Incomplete enterprise skill")

  if (skill.platform !== (process.platform === "win32" ? "win32" : "posix"))
    throw new Error("Incompatible skill platform")

  const sorted = [...resources].sort((a, b) =>
    Buffer.compare(Buffer.from(a.relative_path), Buffer.from(b.relative_path)),
  )

  if (sha(sorted.map((f) => f.relative_path + "\0" + f.digest + "\0" + f.size + "\x01").join("")) !== skill.digest)
    throw new Error("Enterprise skill digest mismatch")
  const expected = new Map(resources.map((f) => [f.relative_path, f]))
  const directory = path.join(root, skill.digest.slice(7))

  const installed = {
    name: skill.name,
    resource_id: skill.resource_id,
    ...(skill.authorization_source && { authorization_source: skill.authorization_source }),
    digest: skill.digest,
    path: path.join(directory, "SKILL.md"),
    description: skill.description,
    files: resources.map((file) => ({ relative_path: file.relative_path, digest: file.digest })),
  }

  if (await verifyCache(directory, expected)) return installed
  // Only reuse the exact currently authorized content from the same agent's former cache.
  const old = previous && path.join(previous, skill.digest.slice(7))

  const pkg =
    old && (await verifyCache(old, expected))
      ? {
          resources,
          entries: await Promise.all(
            resources.map(async (file) => ({
              ...file,
              body_base64: await readFile(path.join(old, file.relative_path), "base64"),
            })),
          ),
        }
      : await download()

  if (pkg.entries.length !== resources.length || pkg.resources.length !== resources.length)
    throw new Error("Incomplete enterprise skill package")
  const files = new Set<string>()

  for (const file of pkg.resources) {
    const match = expected.get(file.relative_path)

    if (!match || match.size !== file.size || match.digest !== file.digest || files.has(file.relative_path))
      throw new Error("Invalid enterprise skill resource")
    files.add(file.relative_path)
  }

  await mkdir(root, { recursive: true, mode: 0o700 })
  const staging = await mkdtemp(path.join(root, ".stage-"))

  try {
    const names = new Set<string>()

    for (const file of pkg.entries) {
      const relative = file.relative_path
      const folded = relative.normalize("NFC").toLowerCase()

      if (
        names.has(folded) ||
        relative
          .split("/")
          .some(
            (s) =>
              !s ||
              s === "." ||
              s === ".." ||
              /[\\:\x00-\x1f<>|?*"]/.test(s) ||
              /[. ]$/.test(s) ||
              /^(con|nul|prn|aux|com[1-9]|lpt[1-9])(\.|$)/i.test(s),
          )
      )
        throw new Error("Invalid enterprise skill path")
      names.add(folded)
      const body = Buffer.from(file.body_base64, "base64")
      const match = expected.get(relative)

      if (
        !match ||
        file.size !== body.length ||
        match.size !== file.size ||
        match.digest !== file.digest ||
        sha(body) !== file.digest
      )
        throw new Error("Enterprise skill file mismatch")
      const destination = path.join(staging, relative)
      await mkdir(path.dirname(destination), { recursive: true, mode: 0o700 })
      await writeFile(destination, body, { flag: "wx", mode: 0o600 })
    }

    // Replace a damaged copy only after the entire replacement is verified.
    if (!(await verifyCache(directory, expected))) {
      // An edited or extra file may belong to the user. Keep the damaged copy outside the active packages.
      if (await lstat(directory).catch(() => undefined)) {
        const recovery = path.join(root, "..", ".recovery")
        await mkdir(recovery, { recursive: true, mode: 0o700 })
        await rename(directory, path.join(recovery, randomUUID()))
      }

      await rename(staging, directory)
    }

    return installed
  } finally {
    await rm(staging, { recursive: true, force: true })
  }
}

async function verifyCache(directory: string, expected: Map<string, Skill["resources"][number]>) {
  const root = await lstat(directory).catch(() => undefined)

  if (!root?.isDirectory()) return false
  const entries = await readdir(directory, { recursive: true, withFileTypes: true })
  const files = entries.filter((entry) => !entry.isDirectory())

  if (files.length !== expected.size) return false

  for (const file of files) {
    if (!file.isFile()) return false
    const absolute = path.join(file.parentPath, file.name)
    const resource = expected.get(path.relative(directory, absolute).split(path.sep).join("/"))

    if (
      !resource ||
      (await lstat(absolute)).size !== resource.size ||
      sha(await readFile(absolute)) !== resource.digest
    )
      return false
  }

  return true
}
