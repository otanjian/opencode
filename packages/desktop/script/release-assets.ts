import { createReadStream } from "node:fs"
import { createHash, sign, type KeyObject } from "node:crypto"
import { releasePayload, verifyRelease } from "@opencode/util/desktop-signature"
import { stat } from "node:fs/promises"
import path from "node:path"
import { gunzipSync } from "node:zlib"
import { Schema } from "effect"
import { isDeepStrictEqual } from "node:util"
import { updateArtifact, updateURL, updateSource, updateVersion } from "@opencode/util/desktop-update"

const BlockMap = Schema.fromJsonString(
  Schema.Struct({
    version: Schema.Literal("2"),
    files: Schema.Array(
      Schema.Struct({
        offset: Schema.Literal(0),
        checksums: Schema.Array(Schema.NonEmptyString),
        sizes: Schema.Array(Schema.Int),
      }),
    ),
  }),
)

export async function digests(file: string) {
  const sha512 = createHash("sha512")
  const sha256 = createHash("sha256")
  const stream = createReadStream(file)

  for await (const chunk of stream) {
    sha512.update(chunk)
    sha256.update(chunk)
  }

  if (!stream.bytesRead) throw new Error(`Empty artifact: ${file}`)

  return { size: stream.bytesRead, sha512: sha512.digest("base64"), sha256: sha256.digest("hex") }
}

export async function writeFeed(
  dir: string,
  version: string,
  targets: readonly string[],
  notes: string,
  key?: KeyObject,
) {
  const mac = targets[0]?.startsWith("mac-")

  if (
    !targets.length ||
    targets.some((target) => !/^(mac|win)-(x64|arm64)$/.test(target) || target.startsWith("mac-") !== mac)
  )
    throw new Error("Expected one platform per feed")

  if (new Set(targets).size !== targets.length) throw new Error("Duplicate update architecture")

  const ext = mac ? "zip" : "exe"

  const files = await Promise.all(
    targets.map(async (target) => {
      const name = updateArtifact(version, target, ext)
      const file = path.join(dir, name)
      const blockmap = file + ".blockmap"
      const index = Schema.decodeUnknownSync(BlockMap)(gunzipSync(await Bun.file(blockmap).bytes()).toString())
      const blocks = index.files[0]
      const size = (await stat(file)).size

      if (
        index.files.length !== 1 ||
        blocks.sizes.length !== blocks.checksums.length ||
        blocks.sizes.some((n) => n <= 0) ||
        blocks.sizes.reduce((sum, n) => sum + n, 0) !== size
      )
        throw new Error(`Invalid blockmap for ${name}`)

      const hash = await digests(file)

      for (const asset of [file, blockmap, ...(mac ? [path.join(dir, updateArtifact(version, target, "dmg"))] : [])]) {
        const digest = asset === file ? hash : await digests(asset)
        await Bun.write(asset + ".sha256", `${digest.sha256}  ${path.basename(asset)}\n`)
      }

      return { url: updateURL(version, target, ext), sha512: hash.sha512, size }
    }),
  )

  const manifest = {
    version,
    files,
    path: files[0].url,
    sha512: files[0].sha512,
    releaseDate: new Date().toISOString(),
    releaseNotes: notes,
  }

  const result = key
    ? { ...manifest, signature: sign(null, releasePayload(manifest), key).toString("base64") }
    : manifest

  if (key) verifyRelease(result)

  const name = mac ? "latest-mac.yml" : "latest.yml"
  await Bun.write(path.join(dir, name), JSON.stringify(result, null, 2) + "\n")

  return result
}

const Release = Schema.Struct({
  channel: Schema.Literals(["prod", "beta"]),
  version: Schema.String,
  targets: Schema.Array(Schema.String),
  feed: Schema.String,
  preview: Schema.Boolean,
  url: Schema.String,
  manifest: Schema.Struct({
    version: Schema.String,
    path: Schema.String,
    sha512: Schema.String,
    releaseNotes: Schema.NonEmptyString,
    signature: Schema.optional(Schema.String),
    files: Schema.Array(Schema.Struct({ url: Schema.String, size: Schema.Int, sha512: Schema.String })),
  }),
})

const Manual = Schema.Struct({ version: Schema.String, manual: Schema.Literal(true), notes: Schema.NonEmptyString })

export async function manualPlan(dir: string, version: string) {
  const report = Schema.decodeUnknownSync(Manual)(await Bun.file(path.join(dir, "release.json")).json())

  if (report.version !== version || !updateVersion("prod", version)) throw new Error("Invalid manual release")
  const assets = []

  for (const target of ["mac-arm64", "mac-x64", "win-x64"]) {
    const name = updateArtifact(version, target, target === "win-x64" ? "exe" : "dmg")
    assets.push(...(await verifiedFiles(dir, name)))
  }

  return { notes: report.notes, assets }
}

/** Only upload files validated against the local build report. */
export async function releasePlan(dir: string, version: string, os: "mac" | "win", appSigned = false) {
  const report = await Bun.file(path.join(dir, "release.json")).json()
  const data = Schema.decodeUnknownSync(Release)(report)
  const file = os === "mac" ? "latest-mac.yml" : "latest.yml"
  const manifestPath = path.join(dir, file)
  const manifest = Bun.file(manifestPath)

  if (appSigned || data.manifest.signature !== undefined) verifyRelease(data.manifest)

  if (
    !updateVersion(data.channel, version) ||
    data.version !== version ||
    data.manifest.version !== version ||
    data.manifest.path !== data.manifest.files[0]?.url ||
    data.manifest.sha512 !== data.manifest.files[0]?.sha512 ||
    data.url !== updateSource(data.channel, data.feed) ||
    (data.preview && !data.feed.startsWith("rdai-beta-updates-")) ||
    !isDeepStrictEqual(await manifest.json(), report.manifest)
  )
    throw new Error("Inconsistent release, channel or manifest")

  if (
    !data.targets.length ||
    new Set(data.targets).size !== data.targets.length ||
    data.targets.length !== data.manifest.files.length
  )
    throw new Error("Incomplete release")

  const assets = []
  const ext = os === "mac" ? "zip" : "exe"

  for (const [i, target] of data.targets.entries()) {
    const entry = data.manifest.files[i]

    if (![os + "-arm64", os + "-x64"].includes(target) || entry.url !== updateURL(version, target, ext))
      throw new Error("Unexpected release target or URL")

    for (const suffix of [ext, ext + ".blockmap", ...(os === "mac" ? ["dmg"] : [])]) {
      const name = updateArtifact(version, target, suffix)
      assets.push(...(await verifiedFiles(dir, name, suffix === ext ? entry : undefined)))
    }
  }

  return { ...data, assets, file, manifestFile: manifest, manifestHash: (await digests(manifestPath)).sha256 } as const
}

async function verifiedFiles(dir: string, name: string, entry?: { size: number; sha512: string }) {
  const asset = path.join(dir, name)
  const hash = await digests(asset)
  const sidecar = Bun.file(asset + ".sha256")

  if (
    (await sidecar.text()).trimEnd() !== hash.sha256 + "  " + name ||
    (entry && (hash.size !== entry.size || hash.sha512 !== entry.sha512))
  )
    throw new Error("Modified release file: " + name)

  return [
    { name, body: Bun.file(asset), sha256: hash.sha256 },
    { name: name + ".sha256", body: sidecar, sha256: (await digests(asset + ".sha256")).sha256 },
  ]
}

export function checkPromotion(channel: string, previous: string, next: string) {
  if (
    !updateVersion(channel, next) ||
    (previous !== "none" && (!updateVersion(channel, previous) || Bun.semver.order(next, previous) !== 1))
  )
    throw new Error("Expected a newer version on the same channel")
}
