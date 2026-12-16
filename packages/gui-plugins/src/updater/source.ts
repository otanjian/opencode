import { createHash } from "node:crypto"
import { createReadStream } from "node:fs"
import type { Certificate } from "electron"
import { Option, Schema } from "effect"
import { verifyRelease } from "@opencode/util/desktop-signature"
import {
  downloadManifest,
  releaseFingerprint,
  updateRoot,
  updateURL,
  updateVersion,
  validUpdateFolder,
} from "@opencode/util/desktop-update"

const Config = Schema.fromJsonString(
  Schema.Union([
    Schema.Struct({ provider: Schema.Literal("rdai-manual"), url: Schema.Literal(downloadManifest) }),
    Schema.Struct({
      provider: Schema.Literal("generic"),
      url: Schema.String,
      useMultipleRangeRequest: Schema.Literal(false),
      updaterCacheDirName: Schema.String,
      publisherName: Schema.optional(Schema.NonEmptyString),
      rdaiSignature: Schema.optional(Schema.Literal("ed25519")),
    }),
  ]),
)

export function updateFeed(text: string, channel: string, os: string) {
  if (os !== "darwin" && os !== "win32") return
  const config = Option.getOrUndefined(Schema.decodeUnknownOption(Config)(text))

  if (!config) return
  const mac = os === "darwin"

  if (config.provider === "rdai-manual") {
    if (channel !== "prod") return

    return {
      manual: true as const,
      appSigned: false as const,
      channel,
      os,
      manifest: config.url,
      publisher: undefined,
      artifact: (version: string, cpu: string) =>
        updateURL(version, `${mac ? "mac" : "win"}-${cpu}`, mac ? "dmg" : "exe"),
    }
  }

  if (config.updaterCacheDirName !== `rdai-desktop-${channel}-updater`) return

  const appSigned = config.rdaiSignature === "ed25519"

  if (appSigned && (config.publisherName || channel !== "prod" || config.url !== updateRoot + "/stable/")) return

  if (!appSigned && os === "win32" && !config.publisherName?.trim()) return

  const folder = config.url.slice(updateRoot.length + 1, -1)

  if (!validUpdateFolder(channel, folder) || config.url !== `${updateRoot}/${folder}/`) return

  return {
    manual: false as const,
    appSigned,
    channel,
    manifest: config.url + (mac ? "latest-mac.yml" : "latest.yml"),
    publisher: config.publisherName,
    artifact: (version: string, cpu: string) =>
      updateURL(version, `${mac ? "mac" : "win"}-${cpu}`, mac ? "zip" : "exe"),
  }
}

export type Feed = NonNullable<ReturnType<typeof updateFeed>>

const Downloads = Schema.fromJsonString(
  Schema.Struct({
    schemaVersion: Schema.Literal(1),
    releases: Schema.NonEmptyArray(
      Schema.Struct({
        version: Schema.String,
        downloads: Schema.Record(Schema.String, Schema.Struct({ url: Schema.String })),
      }),
    ),
  }),
)

export function selectInstaller(feed: Feed, input: string, current: string, cpu: string) {
  const latest = Schema.decodeUnknownSync(Downloads)(input).releases[0]
  const version = latest.version

  if (!feed.manual || !updateVersion("prod", version) || !updateVersion("prod", current))
    throw new Error("Invalid RDAI installer version")

  if (version.localeCompare(current, "en", { numeric: true }) <= 0) return

  const mac = feed.os === "darwin"

  if (cpu !== "x64" && !(mac && cpu === "arm64")) throw new Error("Unsupported RDAI installer architecture")
  const url = feed.artifact(version, cpu)

  if (latest.downloads[mac ? `mac-${cpu}` : "windows-x64"]?.url !== url) throw new Error("Invalid RDAI installer URL")

  return { mode: "external", version, url } as const
}

const File = Schema.Struct({ url: Schema.String, sha512: Schema.String, size: Schema.Number })

const Manifest = Schema.Struct({
  version: Schema.String,
  files: Schema.Array(File),
  releaseNotes: Schema.optional(Schema.String),
  signature: Schema.optional(Schema.String),
  packages: Schema.optional(Schema.Never),
})

// Restrict the provider to one verified native file, including on Windows ARM under emulation.
export function selectUpdate(feed: Feed, info: { version: string; files: readonly object[] }, cpu: string) {
  if (feed.manual) throw new Error("Manual installer cannot be staged")
  const manifest = Schema.decodeUnknownSync(Manifest)(info)

  if (!updateVersion(feed.channel, manifest.version)) throw new Error("Incompatible RDAI update channel")

  if (feed.appSigned) verifyRelease(manifest)

  const urls = new Set(["x64", "arm64"].map((arch) => feed.artifact(manifest.version, arch)))

  for (const file of manifest.files) {
    if (!urls.delete(file.url)) throw new Error("Invalid RDAI update URL")

    if (!Number.isSafeInteger(file.size) || file.size <= 0 || !/^[A-Za-z0-9+/]{86}==$/.test(file.sha512))
      throw new Error("Missing RDAI update size or SHA-512")
  }

  const file = manifest.files.find((entry) => entry.url === feed.artifact(manifest.version, cpu))

  if (!file) throw new Error(`No RDAI update for ${cpu}`)

  return file
}

// Only the pinned, in-date IP certificate can resolve Chromium's ERR_CERT_AUTHORITY_INVALID.
export function trustReleaseCertificate(
  hostname: string,
  errorCode: number,
  certificate: Pick<Certificate, "fingerprint" | "validStart" | "validExpiry">,
) {
  const now = Date.now() / 1000

  return (
    errorCode === -202 &&
    hostname === new URL(updateRoot).hostname &&
    certificate.fingerprint === releaseFingerprint &&
    certificate.validStart <= now &&
    now < certificate.validExpiry
  )
}

// electron-updater follows redirects. Enforce the same boundary on every request in its private session.
export function allowedRequest(url: string, manifest: string, current: string, next?: string) {
  if (url.split("?")[0] === manifest) return true

  return !!next && (url === next || url === next + ".blockmap" || url === current + ".blockmap")
}

// The updater can reuse an already downloaded file. Recheck the exact bytes before executing it.
export async function verifyDownload(path: string, file: typeof File.Type) {
  const result = await digest(path, "sha512")

  if (result.size !== file.size || result.hash.digest("base64") !== file.sha512)
    throw new Error("RDAI update integrity check failed")
}

export async function verifyInstaller(path: string, name: string, checksum: string) {
  const result = await digest(path, "sha256")

  if (!result.size || checksum.trimEnd() !== result.hash.digest("hex") + "  " + name)
    throw new Error("RDAI installer integrity check failed")
}

async function digest(path: string, algorithm: string) {
  const hash = createHash(algorithm)
  const stream = createReadStream(path)

  for await (const chunk of stream) hash.update(chunk)

  return { hash, size: stream.bytesRead }
}
