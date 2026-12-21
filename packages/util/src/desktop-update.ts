export const releaseServer = "https://183.251.94.94:2223/desktop"
export const releaseFingerprint = "sha256/+3qzVhj72arjM7bPFywIP7eArVLbmIPOQ88Stl1ZFgY="

export const releaseRoot = `${releaseServer}/releases`
export const downloadManifest = `${releaseServer}/manifests/downloads.json`
export const updateRoot = `${releaseServer}/updates`

export function validUpdateFolder(channel: string, folder: string) {
  const match = /^(stable|dev|beta)(-[a-z0-9-]+)?$/.exec(folder)
  return !!match && (match[1] === "stable" ? "prod" : match[1]) === channel
}

// Keep existing build flags and QA data profiles while moving away from release tags.
export function updateFolder(channel: string, tag: string) {
  const folder = tag.replace(/^rdai-(stable|dev|beta)-updates(?=-|$)/, "$1")
  if (folder === tag || !validUpdateFolder(channel, folder)) throw new Error("Invalid RDAI update channel")

  return folder
}

export function updateSource(channel: string, tag: string) {
  return `${updateRoot}/${updateFolder(channel, tag)}/`
}

export function updateVersion(channel: string, version: string) {
  const match = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-(beta|dev)\.(0|[1-9]\d*))?$/.exec(version)

  return !!match && (match[4] ?? "prod") === channel
}

export function updateArtifact(version: string, target: string, ext: string) {
  return `RDAI-${version}-${target}.${ext}`
}

export function updateURL(version: string, target: string, ext: string) {
  return `${releaseRoot}/${version}/${updateArtifact(version, target, ext)}`
}

// Only the pinned, in-date IP certificate can resolve Chromium's ERR_CERT_AUTHORITY_INVALID.
export function trustReleaseCertificate(
  hostname: string,
  errorCode: number,
  certificate: { fingerprint: string; validStart: number; validExpiry: number },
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
