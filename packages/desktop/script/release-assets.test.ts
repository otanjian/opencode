import { expect, test } from "bun:test"
import { createHash, generateKeyPairSync } from "node:crypto"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"
import { updateArtifact, updateSource, updateURL } from "@opencode/util/desktop-update"
import { checkPromotion, manualPlan, releasePlan, writeFeed } from "./release-assets"

const version = "0.0.4"

test("manual publication needs all three named installers, matching sidecars and an explicit stable report", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "rdai-manual-"))

  try {
    const report = path.join(dir, "release.json")
    await Bun.write(report, JSON.stringify({ version, manual: true, notes: "Install manually" }))

    for (const suffix of ["mac-arm64.dmg", "mac-x64.dmg", "win-x64.exe"]) {
      await expect(manualPlan(dir, version)).rejects.toThrow()
      const name = `RDAI-${version}-${suffix}`
      await Bun.write(path.join(dir, name), name)
      await Bun.write(path.join(dir, name + ".sha256"), createHash("sha256").update(name).digest("hex") + "  " + name)
    }

    const result = await manualPlan(dir, version)
    expect(result.assets).toHaveLength(6)
    expect(result.notes).toBe("Install manually")
    await expect(manualPlan(dir, "0.0.4-beta.1")).rejects.toThrow()
    await expect(releasePlan(dir, version, "win")).rejects.toThrow()
    await Bun.write(path.join(dir, `RDAI-${version}-win-x64.exe`), "broken")
    await expect(manualPlan(dir, version)).rejects.toThrow("Modified release file")
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test.each([
  { targets: ["mac-arm64", "mac-x64"], ext: "zip", manifest: "latest-mac.yml" },
  { targets: ["win-x64", "win-arm64"], ext: "exe", manifest: "latest.yml" },
])("builds $manifest from the final bytes of all selected architectures", async ({ targets, ext, manifest }) => {
  const dir = await mkdtemp(path.join(tmpdir(), "rdai-feed-"))

  try {
    const files = targets.map((target) => path.join(dir, updateArtifact(version, target, ext)))

    for (const file of files) {
      await Bun.write(file, file.repeat(4000))

      if (ext === "zip") await Bun.write(file.replace(/\.zip$/, ".dmg"), "manual installer")
    }

    const script = path.resolve(import.meta.dir, "../../../.github/release/blockmap.mjs")
    const index = Bun.spawn(["node", script, ...files])
    expect(await index.exited).toBe(0)
    const release = await writeFeed(dir, version, targets, "Two architectures")
    expect(await Bun.file(path.join(dir, manifest)).json()).toEqual(release)

    for (const [i, file] of files.entries()) {
      const bytes = await Bun.file(file).bytes()
      const sha512 = createHash("sha512").update(bytes).digest("base64")
      const sha256 = createHash("sha256").update(bytes).digest("hex")
      expect(release.files[i]).toEqual({ url: updateURL(version, targets[i], ext), size: bytes.length, sha512 })
      expect(await Bun.file(file + ".sha256").text()).toBe(`${sha256}  ${path.basename(file)}\n`)
    }

    const os = ext === "zip" ? "mac" : "win"
    const feed = "rdai-stable-updates"

    const report = {
      version,
      feed,
      channel: "prod",
      preview: false,
      url: updateSource("prod", feed),
      targets,
      manifest: release,
    }

    const saved = path.join(dir, "release.json")
    await Bun.write(saved, JSON.stringify(report))
    const plan = await releasePlan(dir, version, os)
    await expect(releasePlan(dir, version, os, true)).rejects.toThrow("signature")
    await expect(
      writeFeed(dir, version, targets, "Wrong signer", generateKeyPairSync("ed25519").privateKey),
    ).rejects.toThrow("signature")
    expect(plan.assets).toHaveLength(ext === "zip" ? 12 : 8)
    expect(plan.file).toEqual(manifest)
    expect(plan.manifest.releaseNotes).toBe("Two architectures")
    await Bun.write(saved, JSON.stringify({ ...report, preview: true }))
    await expect(releasePlan(dir, version, os)).rejects.toThrow("Inconsistent")
    await Bun.write(saved, JSON.stringify(report))
    await Bun.write(path.join(dir, manifest), JSON.stringify({ ...release, version: "0.0.1" }))
    await expect(releasePlan(dir, version, os)).rejects.toThrow("Inconsistent")

    for (const change of [{ path: "https://example.com/file" }, { sha512: "wrong" }]) {
      const edited = { ...release, ...change }
      await Bun.write(saved, JSON.stringify({ ...report, manifest: edited }))
      await Bun.write(path.join(dir, manifest), JSON.stringify(edited))
      await expect(releasePlan(dir, version, os)).rejects.toThrow("Inconsistent")
    }

    await Bun.write(saved, JSON.stringify(report))
    await Bun.write(path.join(dir, manifest), JSON.stringify(release))
    await Bun.write(files[0], "modified after indexing")
    await expect(releasePlan(dir, version, os)).rejects.toThrow("Modified release file")
    await expect(writeFeed(dir, version, targets, "changed")).rejects.toThrow("Invalid blockmap")
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test("rejects incomplete or mixed feed inputs", async () => {
  for (const targets of [[], ["win-x64", "mac-arm64"], ["mac-arm64", "mac-arm64"]])
    await expect(writeFeed(".", version, targets, "")).rejects.toThrow()
})

test("a promotion cannot roll a channel back or cross preview and stable", () => {
  checkPromotion("prod", "none", "0.0.1")
  checkPromotion("beta", "0.0.3-beta.9", "0.0.3-beta.10")

  for (const [channel, previous, next] of [
    ["prod", "0.0.3", "0.0.2"],
    ["beta", "0.0.3-beta.10", "0.0.3-beta.2"],
    ["prod", "0.0.3", "0.0.3"],
    ["prod", "0.0.3-beta.2", "0.0.3"],
    ["beta", "none", "0.0.3"],
  ])
    expect(() => checkPromotion(channel, previous, next)).toThrow()
})
