import { createHash } from "node:crypto"
import { createReadStream } from "node:fs"
import type { Certificate } from "electron"
import { Option, Schema } from "effect"
import { releaseFingerprint, releaseRoot, updateTag, updateURL, updateVersion } from "@opencode/util/desktop-update"

const Config = Schema.fromJsonString(
  Schema.Struct({
    provider: Schema.Literal("generic"),
    url: Schema.String,
    useMultipleRangeRequest: Schema.Literal(false),
    updaterCacheDirName: Schema.String,
    publisherName: Schema.optional(Schema.NonEmptyString),
  }),
)

export function updateFeed(text: string, channel: string, os: string) {
  if (os !== "darwin" && os !== "win32") return
  const config = Option.getOrUndefined(Schema.decodeUnknownOption(Config)(text))

  if (!config || config.updaterCacheDirName !== `rdai-desktop-${channel}-updater`) return

  if (os === "win32" && !config.publisherName?.trim()) return

  const tag = config.url.slice(releaseRoot.length + 1, -1)

  if (!updateTag(channel, tag) || config.url !== `${releaseRoot}/${tag}/`) return

  const mac = os === "darwin"

  return {
    channel,
    manifest: config.url + (mac ? "latest-mac.yml" : "latest.yml"),
    publisher: config.publisherName,
    artifact: (version: string, cpu: string) =>
      updateURL(version, `${mac ? "mac" : "win"}-${cpu}`, mac ? "zip" : "exe"),
  }
}

export type Feed = NonNullable<ReturnType<typeof updateFeed>>

const File = Schema.Struct({ url: Schema.String, sha512: Schema.String, size: Schema.Number })

const Manifest = Schema.Struct({
  version: Schema.String,
  files: Schema.Array(File),
  packages: Schema.optional(Schema.Never),
})

// Restrict the provider to one verified native file, including on Windows ARM under emulation.
export function selectUpdate(feed: Feed, info: { version: string; files: readonly object[] }, cpu: string) {
  const manifest = Schema.decodeUnknownSync(Manifest)(info)

  if (!updateVersion(feed.channel, manifest.version)) throw new Error("Incompatible RDAI update channel")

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
    hostname === new URL(releaseRoot).hostname &&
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
  const hash = createHash("sha512")
  const stream = createReadStream(path)

  for await (const chunk of stream) hash.update(chunk)

  if (stream.bytesRead !== file.size || hash.digest("base64") !== file.sha512)
    throw new Error("RDAI update integrity check failed")
}
