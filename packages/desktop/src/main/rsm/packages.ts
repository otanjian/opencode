import { createHash } from "node:crypto"
import { lstat, mkdir, mkdtemp, readFile, readdir, rename, rm, writeFile } from "node:fs/promises"
import path from "node:path"
import type { RuntimeManifest, SkillPackage } from "./client"

const sha = (body: Buffer | string) => "sha256:" + createHash("sha256").update(body).digest("hex")

type Skill = RuntimeManifest["skills"][number]

export async function installSkill(root: string, skill: Skill, download: () => Promise<SkillPackage>) {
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
    digest: skill.digest,
    path: path.join(directory, "SKILL.md"),
    description: skill.description,
    files: resources.map((file) => ({ relative_path: file.relative_path, digest: file.digest })),
  }

  if (await verifyCache(directory, expected)) return installed
  const pkg = await download()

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

    // Only this agent/revision owns the digest cache. Replace a damaged copy after the download is verified.
    if (!(await verifyCache(directory, expected))) {
      await rm(directory, { recursive: true, force: true })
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
