import { downloadManifest, updateSource, updateVersion } from "@opencode/util/desktop-update"
import type { Channel } from "./utils"

export function packagedUpdateConfig(channel: Channel, os: string, env: NodeJS.ProcessEnv) {
  if (env.RDAI_MANUAL_UPDATES === "1") {
    if (
      env.RDAI_UPDATE_FEED ||
      env.RDAI_APP_SIGNED === "1" ||
      channel !== "prod" ||
      !updateVersion(channel, env.OPENCODE_VERSION ?? "") ||
      (os !== "darwin" && os !== "win32")
    )
      throw new Error("Manual downloads require a stable desktop build without an automatic update feed")

    return { provider: "rdai-manual", url: downloadManifest }
  }

  const update = updateConfig(channel, os, env)

  if (!update) return

  return {
    ...update.publish,
    updaterCacheDirName: `${update.name}-updater`,
    publisherName: update.publisherName,
    rdaiSignature: env.RDAI_APP_SIGNED === "1" ? "ed25519" : undefined,
  }
}

export function updateConfig(channel: Channel, os: string, env: NodeJS.ProcessEnv) {
  const tag = env.RDAI_UPDATE_FEED
  const appSigned = env.RDAI_APP_SIGNED === "1"

  if (appSigned && (tag !== "rdai-stable-updates" || channel !== "prod" || env.RDAI_WINDOWS_PUBLISHER))
    throw new Error("App-signed updates require the stable feed without a platform publisher")

  if (!tag || os === "linux") return

  const version = env.OPENCODE_VERSION ?? ""

  if (!updateVersion(channel, version)) throw new Error("Version does not match update channel")
  const url = updateSource(channel, tag)
  const publisherName = env.RDAI_WINDOWS_PUBLISHER?.trim()

  if (os === "win32" && !appSigned && !publisherName)
    throw new Error("RDAI_WINDOWS_PUBLISHER is required for Windows updates")

  // PE versions consist of four 16-bit integers. Keep the full SemVer in the app and the feed.
  const parts = version.split(/-(?:beta|dev)\./)
  const revision = parts[1] ?? "0"
  const buildNumber = Number(revision) <= 65535 ? revision : "0"

  if (os === "win32" && parts[0].split(".").some((part) => Number(part) > 65535))
    throw new Error("Windows version exceeds the PE version limit")

  return {
    ...(os === "win32" && { buildNumber, buildVersion: `${parts[0]}.${buildNumber}` }),
    publish: { provider: "generic" as const, url, useMultipleRangeRequest: false },
    name: `rdai-desktop-${channel}`,
    publisherName: os === "win32" ? publisherName : undefined,
  }
}
