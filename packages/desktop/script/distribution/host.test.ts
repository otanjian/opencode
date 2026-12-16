import { expect, test } from "bun:test"
import { createHash } from "node:crypto"
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"
import { distribute } from "./host"

test("manual publication verifies the exact archive, publishes downloads and never activates an update feed", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "rdai-manual-host-"))
  const root = path.join(dir, "desktop")
  const website = path.join(dir, "rsmagent/channel/web/static/desktop/releases.json")
  const downloads = path.join(root, "manifests/downloads.json")
  const version = "0.0.3"
  const from = "0.0.2"
  const source = JSON.stringify({ schemaVersion: 1, releases: [{ version: from, downloads: {} }] })
  const assets: { name: string; sha256: string; size: number }[] = []
  const request = { op: "website", version, from, manual: { notes: "Install manually", assets } } as const
  const stable = path.join(root, "updates/stable/latest.yml")

  try {
    await Bun.write(website, source)
    await Bun.write(downloads, source)
    await Bun.write(stable, "untouched")

    for (const suffix of ["mac-arm64.dmg", "mac-x64.dmg", "win-x64.exe"]) {
      await expect(distribute(root, request)).rejects.toThrow()
      const name = "RDAI-0.0.3-" + suffix
      const sha256 = createHash("sha256").update(suffix).digest("hex")
      const sidecar = sha256 + "  " + name
      const file = path.join(root, "releases", version, name)
      await Bun.write(file, suffix)
      await Bun.write(file + ".sha256", sidecar)
      assets.push(
        { name, sha256, size: suffix.length },
        {
          name: name + ".sha256",
          sha256: createHash("sha256").update(sidecar).digest("hex"),
          size: sidecar.length,
        },
      )
    }

    await expect(distribute(root, { op: "website", version, from })).rejects.toThrow()
    await expect(distribute(root, { ...request, from: "0.0.1" })).rejects.toThrow()
    expect(await Bun.file(website).text()).toBe(source)
    await distribute(root, request)
    await distribute(root, request)
    const next = await Bun.file(website).json()
    expect(next).toEqual(await Bun.file(downloads).json())
    expect(next.releases[0].version).toBe(version)
    expect(next.releases[0].notes[0].text).toBe("Install manually")
    expect(await Bun.file(stable).text()).toBe("untouched")
    expect(await Bun.file(path.join(root, "updates/stable/latest-mac.yml")).exists()).toBe(false)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test("an incomplete upload never replaces a release and a stale publisher cannot change the feed", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "rdai-host-"))

  try {
    const version = "1.0.1-beta.1"
    const file = "latest.yml"
    const feed = "rdai-beta-updates-qa"
    const base = { version, feed, file } as const
    const live = path.join(root, "updates", "beta-qa", file)
    const manifest = JSON.stringify({ version })
    const name = `RDAI-${version}-win-x64.exe`

    const assets = [
      { name, data: "binary" },
      { name: file, data: manifest },
    ].map((entry) => ({
      name: entry.name,
      size: entry.data.length,
      sha256: createHash("sha256").update(entry.data).digest("hex"),
    }))

    const prepare = { ...base, op: "prepare", assets } as const
    const stage = await distribute(root, prepare)
    const dir = path.join(root, "staging", stage)
    await writeFile(path.join(dir, file), manifest)
    await writeFile(path.join(dir, name), "broken")
    const commit = { ...base, op: "commit", stage, assets } as const
    await expect(distribute(root, commit)).rejects.toThrow("mismatch")
    expect(await Bun.file(live).exists()).toBe(false)
    await writeFile(path.join(dir, name), "binary")
    await distribute(root, commit)
    expect(await distribute(root, prepare)).toBe("present")
    await expect(distribute(root, { ...prepare, assets: assets.slice(1) })).rejects.toThrow()
    expect(await Bun.file(live).exists()).toBe(false)

    const activate = { ...base, op: "activate", assets, from: "none" } as const
    await expect(distribute(root, { ...activate, feed: "rdai-stable-updates" })).rejects.toThrow()
    await expect(distribute(root, { ...activate, from: "1.0.0-beta.1" })).rejects.toThrow()
    await distribute(root, activate)
    await distribute(root, activate)
    expect(await readFile(live, "utf8")).toBe(manifest)
    await expect(distribute(root, { ...base, op: "pause", version: "1.0.0-beta.1" })).rejects.toThrow()
    await distribute(root, { ...base, op: "pause" })
    expect(await Bun.file(live + ".paused").exists()).toBe(true)
    await distribute(root, { ...base, op: "resume" })
    expect(await Bun.file(live + ".paused").exists()).toBe(false)
    await writeFile(live, '{"version":"1.0.2-beta.1"}')
    await expect(distribute(root, activate)).rejects.toThrow()
    expect(await Bun.file(live).json()).toEqual({ version: "1.0.2-beta.1" })
    await expect(distribute(root, { ...commit, stage: "../updates" })).rejects.toThrow()
    await expect(distribute(root, { ...base, op: "pause", feed: "rdai-beta-updates-../../" })).rejects.toThrow()
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test("the website switches verified links together and rejects a stale page, a preview or a missing platform", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "rdai-site-"))
  const root = path.join(dir, "desktop")
  const website = path.join(dir, "rsmagent/channel/web/static/desktop/releases.json")
  const downloads = path.join(root, "manifests/downloads.json")
  const version = "0.0.2"
  const name = "RDAI-0.0.2-mac-arm64.dmg"
  const digest = createHash("sha256").update("same bytes").digest("hex")
  const link = name + "?build=" + digest.slice(0, 12)
  const url = "https://183.251.94.94:2223/desktop/releases/0.0.2/" + link

  const source = JSON.stringify({
    schemaVersion: 1,
    releases: [
      { version, releasedAt: "2026-12-12", notes: [], downloads: { "mac-arm64": { url } } },
      { version: "2.4.5-test.20261210", releasedAt: "2026-12-10", notes: [], downloads: {} },
    ],
  })

  const current = source.replace(url, "https://old.example.com/v0.0.2/" + link)
  const sync = { op: "website", version, from: version } as const

  try {
    await Bun.write(website, current)
    await Bun.write(downloads, source)
    await expect(distribute(root, { ...sync, version: "1.0.0-beta.1" })).rejects.toThrow()
    await expect(distribute(root, { ...sync, version: "1.0.0" })).rejects.toThrow()
    await expect(distribute(root, sync)).rejects.toThrow()
    expect(await Bun.file(website).text()).toBe(current)
    const artifact = path.join(root, "releases", version, name)
    await Bun.write(artifact, "same bytes")
    await Bun.write(artifact + ".sha256", digest + "  " + name)
    await Bun.write(website, current.replace("?build=", "?redirect="))
    await expect(distribute(root, sync)).rejects.toThrow("Invalid website asset")
    const stale = source.replace(digest.slice(0, 12), "000000000000")
    await Bun.write(website, stale)
    await Bun.write(downloads, stale)
    await expect(distribute(root, sync)).rejects.toThrow("Unexpected website build")
    await Bun.write(downloads, source)
    await Bun.write(website, current.replace("2026-12-12", "2026-12-13"))
    await expect(distribute(root, sync)).rejects.toThrow()
    await Bun.write(website, current)
    await distribute(root, sync)
    await distribute(root, sync)
    expect(await Bun.file(website).json()).toEqual(JSON.parse(source))

    const publish = { ...sync, version: "0.0.3", removeTest: "2.4.5-test.20261210" }
    const next = path.join(root, "releases", publish.version)
    const stable = path.join(root, "updates", "stable")

    for (const file of ["latest.yml", "latest-mac.yml"]) {
      const info = JSON.stringify({ version: publish.version, releaseNotes: "Same notes" })
      await Bun.write(path.join(next, file), info)
      await Bun.write(path.join(stable, file), info)
    }

    for (const suffix of ["mac-arm64.dmg", "mac-x64.dmg", "win-x64.exe"]) {
      const asset = path.join(next, "RDAI-0.0.3-" + suffix)
      await expect(distribute(root, publish)).rejects.toThrow()
      expect(await Bun.file(website).json()).toEqual(JSON.parse(source))
      await Bun.write(asset, suffix)
      await Bun.write(
        asset + ".sha256",
        createHash("sha256").update(suffix).digest("hex") + "  " + path.basename(asset),
      )
    }

    const pause = { op: "pause", version: publish.version, file: "latest.yml", feed: "rdai-stable-updates" } as const
    await distribute(root, pause)
    await expect(distribute(root, publish)).rejects.toThrow()
    await distribute(root, { ...pause, op: "resume" })
    await expect(distribute(root, { ...publish, removeTest: version })).rejects.toThrow()
    await distribute(root, publish)
    // Recover if the host stopped after publishing the manifest but before replacing the site file.
    await Bun.write(website, current)
    await distribute(root, publish)
    await distribute(root, publish)
    const updated = await Bun.file(website).json()
    expect(updated).toEqual(await Bun.file(downloads).json())
    expect(updated.releases.map((r: { version: string }) => r.version)).toEqual(["0.0.3", "0.0.2"])
    expect(updated.releases[0].downloads["windows-x64"].url).toBe(
      "https://183.251.94.94:2223/desktop/releases/0.0.3/RDAI-0.0.3-win-x64.exe",
    )
    expect(updated.releases[1]).toEqual(JSON.parse(source).releases[0])
    await expect(distribute(root, sync)).rejects.toThrow()
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})
