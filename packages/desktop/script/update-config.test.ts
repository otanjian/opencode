import { expect, test } from "bun:test"
import { updateConfig } from "./update-config"

const env = {
  OPENCODE_VERSION: "0.0.3",
  RDAI_UPDATE_FEED: "rdai-stable-updates",
  RDAI_WINDOWS_PUBLISHER: "Example Publisher",
}

test.each([
  { channel: "prod", os: "win32", version: "0.0.3", tag: "rdai-stable-updates", publisher: "Example Publisher" },
  { channel: "beta", os: "darwin", version: "0.0.3-beta.1", tag: "rdai-beta-updates-42", publisher: undefined },
] as const)("packages $channel with a dedicated source and cache", ({ channel, os, version, tag, publisher }) => {
  const config = updateConfig(channel, os, { ...env, OPENCODE_VERSION: version, RDAI_UPDATE_FEED: tag })
  expect(config?.publish).toEqual({
    provider: "generic",
    url: `https://rd.rsmxm.com.cn/Gitea/rsmai/desktop-download-tests/releases/download/${tag}/`,
    useMultipleRangeRequest: false,
  })
  expect(config?.name).toBe(`rdai-desktop-${channel}`)
  expect(config?.publisherName).toBe(publisher)
})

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
