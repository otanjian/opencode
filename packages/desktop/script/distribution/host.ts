// Invoked over SSH with a JSON request on stdin. This process never listens on a public port.
import { createHash } from "node:crypto"
import { createReadStream, existsSync, readFileSync } from "node:fs"
import { mkdir, mkdtemp, readFile, readdir, rename, rm, rmdir, writeFile } from "node:fs/promises"
import path from "node:path"
import { isDeepStrictEqual } from "node:util"
import { releaseRoot, updateFolder, updateURL, updateVersion } from "@opencode/util/desktop-update"

type Asset = { name: string; size: number; sha256: string }

type Site = {
  op: "website"
  version: string
  from: string
  removeTest?: string
  manual?: { notes: string; assets: Asset[] }
}

export type Request =
  | Site
  | ({ version: string; feed: string; file: "latest.yml" | "latest-mac.yml" } & (
      | { op: "prepare"; assets: Asset[] }
      | { op: "commit"; stage: string; assets: Asset[] }
      | { op: "activate"; from: string; assets: Asset[] }
      | { op: "pause" | "resume" }
    ))

export async function distribute(root: string, input: Request) {
  if (input.op === "website") return website(root, input)
  const channel = input.version.includes("-beta.") ? "beta" : "prod"

  if (!updateVersion(channel, input.version) || !["latest.yml", "latest-mac.yml"].includes(input.file))
    throw new Error("Invalid version or platform")
  const folder = updateFolder(channel, input.feed)
  const staging = path.join(root, "staging")
  const release = path.join(root, "releases", input.version)
  const live = path.join(root, "updates", folder, input.file)

  if (input.op === "prepare" && !existsSync(release)) {
    await mkdir(staging, { recursive: true })

    return path.basename(await mkdtemp(path.join(staging, "upload-")))
  }

  if (input.op === "commit") {
    if (!/^upload-[a-zA-Z0-9]{6}$/.test(input.stage)) throw new Error("Invalid staging directory")
    const source = path.join(staging, input.stage)
    await verify(source, input.assets, true)
    await mkdir(path.dirname(release), { recursive: true })
    await rename(source, release)

    return "uploaded"
  }

  if (input.op === "prepare" || input.op === "activate") {
    await verify(release, input.assets, input.op === "prepare")

    if (input.op === "prepare") return "present"

    if (!input.assets.some((a) => a.name === input.file)) throw new Error("Missing update manifest")
  }

  await mkdir(path.dirname(live), { recursive: true })
  // Serialize the compare and rename across publisher sessions.
  const lock = live + ".lock"
  await mkdir(lock)

  try {
    const active = existsSync(live) ? await readFile(live) : undefined
    const current = active ? JSON.parse(active.toString()).version : "none"
    const paused = live + ".paused"

    if (input.op === "activate") {
      const next = await readFile(path.join(release, input.file))

      if (JSON.parse(next.toString()).version !== input.version) throw new Error("Unexpected manifest version")

      if (!active?.equals(next)) {
        if (current !== input.from || current === input.version) throw new Error("The live manifest has changed")
        await writeFile(live + ".next", next)
        await rename(live + ".next", live)
      }
    } else {
      if (current !== input.version) throw new Error("The live manifest has changed")

      if (input.op === "pause") await writeFile(paused, current)

      if (input.op === "resume") await rm(paused, { force: true })
    }

    return existsSync(paused) ? "paused" : "active"
  } finally {
    await rmdir(lock)
  }
}

async function verify(dir: string, assets: Asset[], exact: boolean) {
  if (
    !assets.length ||
    new Set(assets.map((a) => a.name)).size !== assets.length ||
    (exact && (await readdir(dir)).length !== assets.length)
  )
    throw new Error("Unexpected release contents")

  for (const asset of assets) {
    if (!/^(RDAI-[a-z0-9.-]+|latest(-mac)?\.yml)$/.test(asset.name)) throw new Error("Invalid release filename")
    await checkFile(path.join(dir, asset.name), asset.sha256, asset.size)
  }
}

async function checkFile(file: string, digest: string, size?: number) {
  const stream = createReadStream(file)
  const hash = createHash("sha256")

  for await (const chunk of stream) hash.update(chunk)

  if (!stream.bytesRead || (size !== undefined && stream.bytesRead !== size) || hash.digest("hex") !== digest)
    throw new Error("Remote file mismatch: " + path.basename(file))
}

type Snapshot = {
  schemaVersion: number
  releases: {
    version: string
    releasedAt: string
    notes: { type: string; text: string }[]
    downloads: Record<string, { url: string }>
  }[]
}

async function website(root: string, input: Site) {
  if (!updateVersion("prod", input.version) || !updateVersion("prod", input.from))
    throw new Error("Invalid website version")

  if (input.removeTest !== undefined && !/^\d+\.\d+\.\d+-test\.\d{8}$/.test(input.removeTest))
    throw new Error("Only a dated test release can be removed")
  const page = path.join(root, "../rsmagent/channel/web/static/desktop/releases.json")
  const source = path.join(root, "manifests/downloads.json")
  const lock = source + ".lock"
  await mkdir(lock)

  try {
    const original = await readFile(page)
    const site: Snapshot = JSON.parse(original.toString())
    const snapshot: Snapshot = JSON.parse(await readFile(source, "utf8"))
    const current = site.releases[0].version

    if (site.schemaVersion !== 1 || (current !== input.from && current !== input.version))
      throw new Error("The website has changed")

    // During the first cutover only the hosting prefix may differ.
    for (const row of site.releases) {
      for (const entry of Object.values(row.downloads)) {
        const name = entry.url.split("/").at(-1)

        if (
          !name?.startsWith("RDAI-" + row.version + "-") ||
          !/^RDAI-[0-9a-z.-]+\.(dmg|exe)(\?build=[0-9a-f]{12})?$/.test(name)
        )
          throw new Error("Invalid website asset")
        entry.url = releaseRoot + "/" + row.version + "/" + name
      }
    }

    const retry = snapshot.releases[0].version === input.version && current !== input.version

    if (retry && input.removeTest) site.releases = site.releases.filter((row) => row.version !== input.removeTest)

    if (!isDeepStrictEqual(site, retry ? { ...snapshot, releases: snapshot.releases.slice(1) } : snapshot))
      throw new Error("The website metadata has changed")

    if (input.removeTest) snapshot.releases = snapshot.releases.filter((row) => row.version !== input.removeTest)

    const version = input.version
    const dir = path.join(root, "releases", version)

    if (version !== input.from) {
      const notes = await websiteNotes(root, dir, input)

      if (snapshot.releases[0].version !== version) {
        const releasedAt = new Date().toLocaleDateString("sv-SE", { timeZone: "Asia/Shanghai" })

        if (snapshot.releases.some((r) => r.version === version || r.releasedAt > releasedAt))
          throw new Error("Unexpected website history")
        snapshot.releases.unshift({
          version,
          releasedAt,
          notes: [{ type: "improved", text: notes }],
          downloads: {
            "mac-arm64": { url: updateURL(version, "mac-arm64", "dmg") },
            "mac-x64": { url: updateURL(version, "mac-x64", "dmg") },
            "windows-x64": { url: updateURL(version, "win-x64", "exe") },
          },
        })
      }
    }

    for (const item of Object.values(snapshot.releases[0].downloads)) {
      // Same-version replacements use a digest in the browser URL to avoid immutable caches.
      const url = new URL(item.url)
      const file = path.join(dir, path.basename(url.pathname))
      const sum = (await readFile(file + ".sha256", "utf8")).trimEnd()

      if (url.search && url.search !== "?build=" + sum.slice(0, 12)) throw new Error("Unexpected website build")

      if (sum.slice(64) !== "  " + path.basename(file)) throw new Error("Unexpected checksum filename")
      await checkFile(file, sum.slice(0, 64))
    }

    const content = JSON.stringify(snapshot, null, 2) + "\n"

    if (original.equals(Buffer.from(content))) return "published"
    const history = path.join(root, "history")
    await mkdir(history, { recursive: true })
    await writeFile(path.join(history, "downloads-" + current + "-" + Date.now() + ".json"), original, { flag: "wx" })
    await writeFile(source + ".next", content)
    await writeFile(page + ".next", content)

    if (!original.equals(await readFile(page))) throw new Error("The website has changed")
    await rename(source + ".next", source)
    await rename(page + ".next", page)

    return "published"
  } finally {
    await rmdir(lock)
  }
}

async function websiteNotes(root: string, dir: string, input: Site) {
  const version = input.version

  if (input.manual) {
    if (
      !input.manual.notes.trim() ||
      input.manual.assets.length !== 6 ||
      input.manual.assets.some((a) => !a.name.startsWith("RDAI-" + version + "-")) ||
      version.localeCompare(input.from, "en", { numeric: true }) <= 0
    )
      throw new Error("Invalid manual release")
    await verify(dir, input.manual.assets, true)

    return input.manual.notes
  }

  const feeds = await Promise.all(
    ["latest.yml", "latest-mac.yml"].map(async (name) => {
      const live = path.join(root, "updates", "stable", name)
      const file = await readFile(live)
      const info = JSON.parse(file.toString())

      if (
        existsSync(live + ".paused") ||
        info.version !== version ||
        !file.equals(await readFile(path.join(dir, name)))
      )
        throw new Error("Enable both stable platforms before publishing the website")

      return info
    }),
  )

  if (!feeds[0].releaseNotes || feeds[0].releaseNotes !== feeds[1].releaseNotes)
    throw new Error("Inconsistent release notes")

  return feeds[0].releaseNotes
}

if (import.meta.main) console.log(await distribute(import.meta.dirname, JSON.parse(readFileSync(0, "utf8"))))
