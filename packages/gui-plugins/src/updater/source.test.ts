import { expect, test } from "bun:test"
import { createHash } from "node:crypto"
import { releaseFingerprint, updateURL } from "@opencode/util/desktop-update"
import { allowedRequest, selectUpdate, trustReleaseCertificate, updateFeed, verifyDownload } from "./source"

const config = {
  provider: "generic",
  url: "https://183.251.94.94:2223/Gitea/rsmai/desktop-download-tests/releases/download/rdai-stable-updates/",
  useMultipleRangeRequest: false,
  updaterCacheDirName: "rdai-desktop-prod-updater",
}

const feed = updateFeed(JSON.stringify(config), "prod", "darwin")!

const file = { url: updateURL("0.0.4", "mac-arm64", "zip"), sha512: "A".repeat(86) + "==", size: 256 }

test("limits requests and redirects to the configured feed and selected artifact pair", () => {
  const current = feed.artifact("0.0.2", "arm64")
  const allowed = (url: string) => allowedRequest(url, feed.manifest, current, file.url)
  expect(allowed(feed.manifest + "?noCache=abc")).toBe(true)
  expect(allowed(current + ".blockmap")).toBe(true)
  expect(allowed(file.url)).toBe(true)
  expect(allowed(file.url + ".blockmap")).toBe(true)
  expect(allowed(file.url.replace("183.251.94.94", "example.com"))).toBe(false)
  expect(allowed(file.url.replace(":2223", ":2224"))).toBe(false)
  expect(allowed(current)).toBe(false)
  expect(allowed(file.url.replace("arm64", "x64"))).toBe(false)
  expect(allowed(feed.manifest.replace("stable", "beta"))).toBe(false)
})

test("only trusts the current release certificate for an unknown issuer on the release host", () => {
  const host = "183.251.94.94"
  const cert = { fingerprint: releaseFingerprint, validStart: 0, validExpiry: Number.MAX_SAFE_INTEGER }
  expect(trustReleaseCertificate(host, -202, cert)).toBe(true)
  expect(trustReleaseCertificate("example.com", -202, cert)).toBe(false)
  expect(trustReleaseCertificate(host, -200, cert)).toBe(false)
  expect(trustReleaseCertificate(host, -202, { ...cert, fingerprint: "sha256/other" })).toBe(false)
  expect(trustReleaseCertificate(host, -202, { ...cert, validExpiry: 1 })).toBe(false)
  expect(trustReleaseCertificate(host, -202, { ...cert, validStart: cert.validExpiry })).toBe(false)
})

test("disables malformed sources, unsigned Windows configuration and crossed channels", () => {
  for (const text of [
    "",
    "{}",
    JSON.stringify({ ...config, url: "https://example.org/" }),
    JSON.stringify({ ...config, useMultipleRangeRequest: true }),
  ])
    expect(updateFeed(text, "prod", "darwin")).toBeUndefined()
  expect(updateFeed(JSON.stringify(config), "prod", "win32")).toBeUndefined()
  expect(updateFeed(JSON.stringify(config), "beta", "darwin")).toBeUndefined()
  expect(updateFeed(JSON.stringify({ ...config, publisherName: "Example" }), "prod", "win32")?.manifest).toBe(
    config.url + "latest.yml",
  )
})

test("selects a native update across versions and rejects unknown or ambiguous entries", () => {
  const x64 = { ...file, url: file.url.replace("arm64", "x64") }
  const manifest = { version: "0.0.4", files: [x64, file] }
  expect(selectUpdate(feed, manifest, "arm64")).toEqual(file)

  for (const input of [
    { files: [] },
    { files: [file, file] },
    { files: [x64] },
    { files: [{ ...file, size: -1 }] },
    { files: [{ ...file, url: file.url + "?extra" }] },
    { files: [{ ...file, sha512: "" }] },
    { version: "0.0.4-beta.1" },
    { packages: {} },
  ])
    expect(() => selectUpdate(feed, { ...manifest, ...input }, "arm64")).toThrow()
})

test("Windows selects only the installed architecture's NSIS package and its blockmaps", () => {
  const windows = updateFeed(JSON.stringify({ ...config, publisherName: "Example" }), "prod", "win32")!
  const x64 = { ...file, url: updateURL("0.0.4", "win-x64", "exe") }
  const arm64 = { ...file, url: updateURL("0.0.4", "win-arm64", "exe") }
  const manifest = { version: "0.0.4", files: [arm64, x64] }
  const current = windows.artifact("0.0.2", "x64")
  expect(selectUpdate(windows, manifest, "x64")).toEqual(x64)
  expect(selectUpdate(windows, manifest, "arm64")).toEqual(arm64)
  expect(allowedRequest(current + ".blockmap", windows.manifest, current, x64.url)).toBe(true)
  expect(allowedRequest(x64.url + ".blockmap", windows.manifest, current, x64.url)).toBe(true)
  expect(allowedRequest(arm64.url, windows.manifest, current, x64.url)).toBe(false)
  expect(() => selectUpdate(windows, { ...manifest, files: [x64, file] }, "x64")).toThrow()
})

test("rechecks cached installer bytes and length before handoff", async () => {
  const data = await Bun.file(import.meta.filename).bytes()
  const sha512 = createHash("sha512").update(data).digest("base64")
  const valid = { ...file, size: data.length, sha512 }
  await verifyDownload(import.meta.filename, valid)
  await expect(verifyDownload(import.meta.filename, { ...valid, size: data.length + 1 })).rejects.toThrow("integrity")
  await expect(verifyDownload(import.meta.filename, { ...valid, sha512: file.sha512 })).rejects.toThrow("integrity")
})
