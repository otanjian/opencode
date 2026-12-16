import { expect, test } from "bun:test"
import { createHash, X509Certificate } from "node:crypto"
import { releaseFingerprint, releaseServer } from "@opencode/util/desktop-update"
import { packagedUpdateConfig, updateConfig } from "./update-config"

const env = {
  OPENCODE_VERSION: "0.0.3",
  RDAI_UPDATE_FEED: "rdai-stable-updates",
  RDAI_WINDOWS_PUBLISHER: "Example Publisher",
}

test("the publisher and desktop updater trust the same distribution IP certificate", async () => {
  const cert = new X509Certificate(await Bun.file(new URL("./desktop-183.pem", import.meta.url)).text())
  const ip = new URL(releaseServer).hostname
  expect(cert.checkIP(ip)).toBe(ip)
  expect("sha256/" + createHash("sha256").update(cert.raw).digest("base64")).toBe(releaseFingerprint)
})

test("app-signed updates are explicit and only use the production feed", () => {
  const signed = { OPENCODE_VERSION: "0.0.3", RDAI_APP_SIGNED: "1", RDAI_UPDATE_FEED: env.RDAI_UPDATE_FEED }

  for (const os of ["darwin", "win32"]) {
    expect(packagedUpdateConfig("prod", os, signed)).toMatchObject({
      provider: "generic",
      rdaiSignature: "ed25519",
      url: releaseServer + "/updates/stable/",
      updaterCacheDirName: "rdai-desktop-prod-updater",
    })

    for (const flags of [
      { RDAI_UPDATE_FEED: "" },
      { RDAI_UPDATE_FEED: "rdai-stable-updates-qa" },
      { RDAI_MANUAL_UPDATES: "1" },
      { RDAI_WINDOWS_PUBLISHER: "Example" },
    ])
      expect(() => packagedUpdateConfig("prod", os, { ...signed, ...flags })).toThrow()
  }
})

test("manual releases embed the download manifest without enabling automatic installation", () => {
  const manual = { OPENCODE_VERSION: "0.0.3", RDAI_MANUAL_UPDATES: "1" }

  for (const os of ["darwin", "win32"]) {
    expect(packagedUpdateConfig("prod", os, manual)).toEqual({
      provider: "rdai-manual",
      url: "https://183.251.94.94:2223/desktop/manifests/downloads.json",
    })
    expect(updateConfig("prod", os, manual)).toBeUndefined()
    expect(packagedUpdateConfig("prod", os, {})).toBeUndefined()
    expect(() => packagedUpdateConfig("prod", os, { ...env, ...manual })).toThrow()
  }

  expect(() => packagedUpdateConfig("beta", "darwin", manual)).toThrow()
  expect(() => packagedUpdateConfig("prod", "linux", manual)).toThrow()
  expect(() => packagedUpdateConfig("prod", "win32", { ...manual, OPENCODE_VERSION: "0.0.3-beta.1" })).toThrow()
  expect(packagedUpdateConfig("prod", "win32", env)).toMatchObject({
    provider: "generic",
    publisherName: env.RDAI_WINDOWS_PUBLISHER,
    updaterCacheDirName: "rdai-desktop-prod-updater",
  })
})

test.each([
  {
    channel: "prod",
    os: "win32",
    version: "0.0.3",
    tag: "rdai-stable-updates",
    folder: "stable",
    publisher: "Example Publisher",
  },
  {
    channel: "beta",
    os: "darwin",
    version: "0.0.3-beta.1",
    tag: "rdai-beta-updates-42",
    folder: "beta-42",
    publisher: undefined,
  },
] as const)(
  "packages $channel with a dedicated source and cache",
  ({ channel, os, version, tag, folder, publisher }) => {
    const config = updateConfig(channel, os, { ...env, OPENCODE_VERSION: version, RDAI_UPDATE_FEED: tag })
    expect(config?.publish).toEqual({
      provider: "generic",
      url: `https://183.251.94.94:2223/desktop/updates/${folder}/`,
      useMultipleRangeRequest: false,
    })
    expect(config?.name).toBe(`rdai-desktop-${channel}`)
    expect(config?.publisherName).toBe(publisher)
  },
)

test.each([
  { RDAI_UPDATE_FEED: "rdai-beta-updates" },
  { RDAI_UPDATE_FEED: "rdai-stable-updates/../other" },
  { RDAI_WINDOWS_PUBLISHER: " " },
  { OPENCODE_VERSION: "0.0.3-beta.1" },
  { OPENCODE_VERSION: "0.0.65536" },
])("rejects unsafe Windows releases %o", (input) => {
  expect(() => updateConfig("prod", "win32", { ...env, ...input })).toThrow()
})

test.each([
  { version: "0.0.4-beta.3", expected: "0.0.4.3" },
  { version: "1.2.3-beta.65535", expected: "1.2.3.65535" },
  { version: "1.2.3-beta.2026121501", expected: "1.2.3.0" },
])("preserves the patch version in Windows PE metadata for $version", ({ version, expected }) => {
  const config = updateConfig("beta", "win32", {
    ...env,
    OPENCODE_VERSION: version,
    RDAI_UPDATE_FEED: "rdai-beta-updates-qa",
  })

  expect(config?.buildVersion).toBe(expected)
  expect(config?.buildNumber).toBe(expected.split(".").at(-1))
})
