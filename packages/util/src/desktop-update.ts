export const releaseServer = "https://183.251.94.94:2223/Gitea"
export const releaseRepo = "rsmai/desktop-download-tests"
export const releaseFingerprint = "sha256/+3qzVhj72arjM7bPFywIP7eArVLbmIPOQ88Stl1ZFgY="

// The channel lives in the release tag. electron-updater requests latest*.yml for every channel.
export const releaseRoot = `${releaseServer}/${releaseRepo}/releases/download`

export function updateTag(channel: string, tag: string) {
  const prefix = channel === "prod" ? "stable" : channel

  return (
    /^(stable|dev|beta)$/.test(prefix) &&
    tag.startsWith(`rdai-${prefix}-`) &&
    /^rdai-(stable|dev|beta)-updates(-[a-z0-9-]+)?$/.test(tag)
  )
}

export function updateSource(channel: string, tag: string) {
  if (!updateTag(channel, tag)) throw new Error("Invalid RDAI update channel")

  return `${releaseRoot}/${tag}/`
}

export function updateVersion(channel: string, version: string) {
  const match = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-(beta|dev)\.(0|[1-9]\d*))?$/.exec(version)

  return !!match && (match[4] ?? "prod") === channel
}

export function updateArtifact(version: string, target: string, ext: string) {
  return `RDAI-${version}-${target}.${ext}`
}

export function updateURL(version: string, target: string, ext: string) {
  return `${releaseRoot}/v${version}/${updateArtifact(version, target, ext)}`
}
