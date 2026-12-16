import { expect, test } from "bun:test"
import { createHash } from "node:crypto"
import { releaseFingerprint, updateURL } from "@opencode/util/desktop-update"
import {
  allowedRequest,
  selectInstaller,
  selectUpdate,
  trustReleaseCertificate,
  updateFeed,
  verifyDownload,
  verifyInstaller,
} from "./source"

const config = {
  provider: "generic",
  url: "https://183.251.94.94:2223/desktop/updates/stable/",
  useMultipleRangeRequest: false,
  updaterCacheDirName: "rdai-desktop-prod-updater",
}

const feed = updateFeed(JSON.stringify(config), "prod", "darwin")!

const file = { url: updateURL("0.0.4", "mac-arm64", "zip"), sha512: "A".repeat(86) + "==", size: 256 }

test("app-signed updates require a trusted signature even for a valid URL and hash", () => {
  const settings = { ...config, rdaiSignature: "ed25519" }
  const mac = updateFeed(JSON.stringify(settings), "prod", "darwin")!
  expect(mac.appSigned).toBe(true)
  expect(updateFeed(JSON.stringify(settings), "prod", "win32")?.appSigned).toBe(true)

  for (const flags of [
    { publisherName: "Example" },
    { url: config.url.replace("/stable/", "/stable-qa/") },
    { rdaiSignature: "none" },
  ])
    expect(updateFeed(JSON.stringify({ ...settings, ...flags }), "prod", "win32")).toBeUndefined()

  for (const signature of [undefined, "", Buffer.alloc(64).toString("base64")]) {
    const info = { version: "0.0.4", files: [file], releaseNotes: "text", signature }
    expect(() => selectUpdate(mac, info, "arm64")).toThrow("signature")
  }
})

const manual = JSON.stringify({
  provider: "rdai-manual",
  url: "https://183.251.94.94:2223/desktop/manifests/downloads.json",
})

test("manual sources cannot enable automatic installation or point to another site or channel", () => {
  expect(updateFeed(manual, "beta", "darwin")).toBeUndefined()
  expect(updateFeed(manual, "prod", "linux")).toBeUndefined()
  expect(updateFeed(manual.replace("183.251.94.94", "example.com"), "prod", "darwin")).toBeUndefined()
  expect(updateFeed(manual.replace("https:", "http:"), "prod", "win32")).toBeUndefined()
})

test.each([
  ["darwin", "arm64", "mac-arm64", "mac-arm64.dmg"],
  ["darwin", "x64", "mac-x64", "mac-x64.dmg"],
  ["win32", "x64", "windows-x64", "win-x64.exe"],
])("selects the exact current %s %s installer, never a downgrade or a historical row", (os, cpu, key, suffix) => {
  const source = updateFeed(manual, "prod", os)!
  const version = "0.0.10"
  const url = `https://183.251.94.94:2223/desktop/releases/${version}/RDAI-${version}-${suffix}`
  const release = { version, downloads: { [key]: { url } } }
  const manifest = { schemaVersion: 1, releases: [release, { version: "2.4.5-test.20261210", downloads: {} }] }
  expect(selectInstaller(source, JSON.stringify(manifest), "0.0.9", cpu)).toEqual({ mode: "external", version, url })
  expect(selectInstaller(source, JSON.stringify(manifest), version, cpu)).toBeUndefined()
  expect(selectInstaller(source, JSON.stringify(manifest), "0.1.0", cpu)).toBeUndefined()
  expect(() => selectInstaller(source, JSON.stringify(manifest), "0.0.3", "ia32")).toThrow()
  expect(() => selectInstaller(source, JSON.stringify({ ...manifest, releases: [] }), "0.0.3", cpu)).toThrow()

  for (const row of [
    { ...release, version: "0.0.10-beta.1" },
    { ...release, version: "00.0.10" },
    { ...release, downloads: {} },
    { ...release, downloads: { [key]: { url: url + "?other" } } },
    { ...release, downloads: { [key]: { url: url.replace("183.251.94.94", "example.com") } } },
  ]) {
    expect(() =>
      selectInstaller(source, JSON.stringify({ ...manifest, releases: [row, release] }), "0.0.3", cpu),
    ).toThrow()
  }
})

test("verifies the manual installer's SHA-256 and the corresponding filename before reveal", async () => {
  const data = await Bun.file(import.meta.filename).bytes()
  const sha = createHash("sha256").update(data).digest("hex")
  const name = "RDAI-0.0.4-win-x64.exe"
  await verifyInstaller(import.meta.filename, name, `${sha}  ${name}\r\n`)

  for (const text of [`${sha}  other.exe`, `${"0".repeat(64)}  ${name}`, sha, ""]) {
    await expect(verifyInstaller(import.meta.filename, name, text)).rejects.toThrow("integrity")
  }
})

test("limits requests and redirects to the configured feed and selected artifact pair", () => {
  const current = feed.artifact("0.0.2", "arm64")
  const allowed = (url: string) => allowedRequest(url, feed.manifest, current, file.url)
  expect(allowed(feed.manifest + "?noCache=abc")).toBe(true)
  expect(allowed(current + ".blockmap")).toBe(true)
  expect(file.url).toBe("https://183.251.94.94:2223/desktop/releases/0.0.4/RDAI-0.0.4-mac-arm64.zip")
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
  const unknown = {
    ...config,
    url: config.url.replace("stable", "beta-qa"),
    updaterCacheDirName: "rdai-desktop-beta-qa-updater",
  }

  expect(updateFeed(JSON.stringify(unknown), "beta-qa", "darwin")).toBeUndefined()

  for (const text of [
    "",
    "{}",
    JSON.stringify({ ...config, url: "https://example.org/" }),
    ...["stable/../beta", "stable-qa%2F", "beta-qa", "stable//"].map((name) =>
      JSON.stringify({ ...config, url: config.url.replace("stable", name) }),
    ),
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
