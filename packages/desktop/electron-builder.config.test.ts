import { expect, test } from "bun:test"
import { statSync } from "node:fs"
import { cp, mkdtemp, realpath, rm } from "node:fs/promises"
import { createRequire } from "node:module"
import os from "node:os"
import path from "node:path"
import { fileURLToPath, pathToFileURL } from "node:url"
import type { Configuration } from "electron-builder"
import { getConfig } from "./electron-builder.config"
import { CLI_BINARIES, nodePtyPackage } from "./script/utils"
import { verifyPreviewBinding } from "./script/preview-binding"

// Use electron-builder's matcher so the tests also cover its glob and directory traversal semantics.
const { FileMatcher } = createRequire(import.meta.resolve("electron-builder"))("app-builder-lib/out/fileMatcher")

const channels = [
  { channel: "dev", appId: "cn.com.rsmxm.rongdaai.dev", scheme: "rongdaai-dev", productName: "RDAI Dev" },
  { channel: "beta", appId: "cn.com.rsmxm.rongdaai.beta", scheme: "rongdaai-beta", productName: "RDAI Beta" },
  { channel: "prod", appId: "cn.com.rsmxm.rongdaai", scheme: "rongdaai", productName: "RDAI" },
] as const

function load(channel: string, target?: string): Configuration {
  const previous = process.env.OPENCODE_CHANNEL
  const previousTarget = process.env.OPENCODE_TARGET
  process.env.OPENCODE_CHANNEL = channel

  if (target !== undefined) process.env.OPENCODE_TARGET = target
  else delete process.env.OPENCODE_TARGET

  try {
    return getConfig()
  } finally {
    delete process.env.OPENCODE_CHANNEL
    delete process.env.OPENCODE_TARGET

    if (previous !== undefined) process.env.OPENCODE_CHANNEL = previous

    if (previousTarget !== undefined) process.env.OPENCODE_TARGET = previousTarget
  }
}

function trimFilter(dir: string, config: Configuration) {
  const patterns = Array.isArray(config.files) ? config.files.flatMap((value) => (value ? [String(value)] : [])) : []

  return new FileMatcher(dir, "", (value: string) => value, [
    "**/*",
    ...patterns.filter((value) => value.startsWith("!")),
  ]).createFilter()
}

test.each(channels)("channel identity for $channel", ({ channel, appId, scheme, productName }) => {
  const config = load(channel)
  expect(config.appId).toBe(appId)
  expect(config.productName).toBe(productName)
  expect(config.protocols).toEqual({ name: productName, schemes: [scheme] })
  // Ordinary local builds stay offline unless an RDAI release feed is explicitly selected.
  expect(config.publish).toBeUndefined()
  expect(config.extraMetadata?.desktopName).toBe(`${appId}.desktop`)
  // The executable must never end in `.desktop`: libappimage resolves the
  // AppImage's desktop entry by globbing `*.desktop`, and an ELF matching
  // that glob breaks integration (anomalyco/opencode#51867).
  expect(config.linux?.executableName).toBe(appId.replace(/\.desktop$/, ""))
  expect(config.linux?.executableName).not.toMatch(/\.desktop$/)
  // The installed `.desktop` filename still derives from `desktopName` so
  // window association (StartupWMClass/desktop file basename) is unchanged.
  expect(config.linux?.syncDesktopName).toBe(true)
  expect(config.linux?.desktop?.entry?.StartupWMClass).toBe(appId)

  for (const fpm of [config.deb?.fpm, config.rpm?.fpm]) {
    expect(fpm).toContainEqual(expect.stringContaining(`/usr/share/metainfo/${appId}.metainfo.xml`))
    expect(fpm?.some((entry) => entry.includes("opencode-desktop.desktop"))).toBe(false)
  }

  // Shared Electron binaries must not ship /usr/lib/.build-id links that collide with other Electron RPMs.
  // fpm rejects flags after the first src=dest mapping, so the flag must come first.
  expect(config.rpm?.fpm?.[0]).toBe("--rpm-rpmbuild-define=_build_id_links none")
  expect(config.deb?.fpm).not.toContain("--rpm-rpmbuild-define=_build_id_links none")
})

test.each([
  {
    target: "windows-x64",
    channel: "prod",
    feed: "rdai-stable-updates",
    version: "0.0.4",
    name: "RDAI",
    pe: "0.0.4.0",
  },
  {
    target: "windows-x64",
    channel: "beta",
    feed: "rdai-beta-updates-qa",
    version: "0.0.4-beta.3",
    name: "RDAI Beta",
    pe: "0.0.4.3",
  },
  { target: "darwin-x64", channel: "beta", feed: "rdai-beta-updates-qa", version: "0.0.4-beta.3", name: "RDAI Beta" },
])("keeps the $target application identity and configures the selected update channel", (row) => {
  const env = {
    OPENCODE_VERSION: row.version,
    RDAI_UPDATE_FEED: row.feed,
    RDAI_WINDOWS_PUBLISHER: "Example",
    RDAI_WINDOWS_CERT_SHA1: "a".repeat(40),
  }

  const previous = Object.keys(env).map((key) => [key, process.env[key]] as const)
  Object.assign(process.env, env)

  try {
    const config = load(row.channel, row.target)
    expect(config.productName).toBe(row.name)
    expect(config.appId).toBe(channels.find((c) => c.channel === row.channel)?.appId)
    expect(config.extraMetadata).toMatchObject({
      name: `rdai-desktop-${row.channel}`,
      version: row.version,
      description: row.name,
      author: { name: "RDAI", email: null },
      homepage: null,
    })
    expect(config.publish).toEqual({
      provider: "generic",
      url: `https://183.251.94.94:2223/desktop/updates/${row.channel === "prod" ? "stable" : "beta-qa"}/`,
      useMultipleRangeRequest: false,
    })

    if (row.target === "windows-x64") {
      expect(config.buildVersion).toBe(row.pe)
      expect(config.buildNumber).toBe(row.pe?.split(".").at(-1))
      expect(config.win?.forceCodeSigning).toBe(true)
      expect(config.win?.verifyUpdateCodeSignature).toBe(true)
      expect(config.win?.signtoolOptions).toMatchObject({ publisherName: "Example", certificateSha1: "a".repeat(40) })
    }
  } finally {
    for (const [key, value] of previous) {
      if (value === undefined) delete process.env[key]
      else process.env[key] = value
    }
  }
})

test.each([
  { channel: "dev", inspect: false },
  { channel: "beta", inspect: true },
  { channel: "prod", inspect: false },
])("Electron fuses for $channel", ({ channel, inspect }) => {
  // Absent keys keep Electron's defaults: NODE_OPTIONS stays on, the asar and file: fuses stay as they are.
  expect(load(channel).electronFuses).toEqual({
    enableCookieEncryption: true,
    runAsNode: false,
    enableNodeCliInspectArguments: inspect,
    resetAdHocDarwinSignature: true,
  })
})

test("the upstream Linux launcher is no longer shipped", async () => {
  expect(await Bun.file(path.join(import.meta.dirname, "resources/linux/opencode-desktop.desktop")).exists()).toBe(
    false,
  )
})

test.each(channels)("macOS bundle for $channel", ({ channel }) => {
  const config = load(channel)
  expect(config.mac?.icon).toBe("resources/icons/icon.icns")
  expect(config.dmg?.icon).toBe("resources/icons/icon.icns")
  // The prod override must keep the rest of the shared macOS settings.
  expect(config.mac?.target).toEqual(["dmg", "zip"])

  for (const key of [
    "NSMicrophoneUsageDescription",
    "NSCameraUsageDescription",
    "NSDocumentsFolderUsageDescription",
    "NSDesktopFolderUsageDescription",
    "NSDownloadsFolderUsageDescription",
    "NSNetworkVolumesUsageDescription",
    "NSRemovableVolumesUsageDescription",
  ]) {
    const value = String(config.mac?.extendInfo?.[key] ?? "")

    expect(value, key).toMatch(/\S/)
    expect(value, key).toContain("RDAI")
    expect(value, key).not.toContain("{{product}}")
  }
})

test("shared packaging defaults", async () => {
  const config = load("dev")
  // Packaging runs in secretless build jobs; the release workflow signs and notarizes afterwards.
  expect(config.mac?.sign).toBeUndefined()
  expect(config.mac?.notarize).toBeUndefined()
  expect(config.win?.signtoolOptions).toBeUndefined()
  expect(config.dmg?.sign).not.toBe(true)
  expect(config.mac?.extendInfo?.NSAutoFillRequiresTextContentTypeForOneTimeCodeOnMac).toBe(true)
  const include = path.join(import.meta.dirname, "resources/windows/installer.nsh")
  expect(config.nsis).toMatchObject({
    include,
    oneClick: false,
    allowToChangeInstallationDirectory: true,
    perMachine: false,
  })
  expect(await Bun.file(include).exists()).toBe(true)
  expect(config.files).toContain("!resources/opencode-cli*")
  expect(config.files).toContain("!resources/RDAI-Engine*")
  expect(config.files).toContain("!resources/RDAI-PTY*")
})

test.each(CLI_BINARIES)("ships the desktop engine and terminal for $target", ({ target, os }) => {
  const config = load("dev", target)
  const ext = os === "win32" ? ".exe" : ""

  if (os !== "linux") {
    expect(config.extraMetadata).toMatchObject({
      name: "rdai-desktop-dev",
      description: "RDAI Dev",
      author: { name: "RDAI", email: null },
      homepage: null,
    })
  }

  expect(config.extraResources).toEqual([
    {
      from: "resources/",
      to: "",
      filter: [`RDAI-Engine${ext}`, "RDAI-Engine.version", `RDAI-PTY${ext}`, "RDAI-identity.md"],
    },
  ])
})

test("trims external dependencies without excluding runtime files", () => {
  const fileStats = statSync(import.meta.filename)
  const dirStats = statSync(import.meta.dirname)
  const filter = trimFilter(import.meta.dirname, load("dev"))

  for (const prefix of ["node_modules/", "node_modules/parent/node_modules/"]) {
    const included = (file: string, stats = fileStats) => filter(path.join(import.meta.dirname, prefix, file), stats)

    // One file for each excluded pattern, including each brace alternative.
    for (const file of [
      "@zip.js/zip.js/dist/zip.js",
      ...["index.cjs", "index.min.js", "index-fflate.js", "deno.json", "eslint.config.mjs"].map(
        (name) => `@zip.js/zip.js/${name}`,
      ),
      ...["d.ts", "d.cts", "d.mts", "d.ts.map", "d.cts.map", "d.mts.map", "js.map", "cjs.map", "mjs.map"].map(
        (extension) => `unrelated/dist/index.${extension}`,
      ),
      "ajv/lib/core.ts",
      "ajv-formats/src/formats.ts",
      "js-yaml/dist/js-yaml.js",
      "js-yaml/dist/js-yaml.min.js",
      "js-yaml/dist/js-yaml.mjs.map",
      "js-yaml/bin/js-yaml.js",
    ]) {
      expect(included(file)).toBe(false)
    }

    for (const file of [
      "@zip.js/zip.js/index.js",
      "@zip.js/zip.js/lib/z-worker-inline.js",
      "electron-updater/out/main.js",
      "electron-updater/out/MacUpdater.js",
      "electron-updater/out/NsisUpdater.js",
      "electron-updater/out/providers/GitHubProvider.js",
      "builder-util-runtime/out/httpExecutor.js",
      "ajv/dist/ajv.js",
      "ajv/dist/refs/json-schema-draft-07.json",
      "ajv-formats/dist/formats.js",
      "js-yaml/index.js",
      "js-yaml/dist/js-yaml.mjs",
      "unrelated/dist/index.js",
      "unrelated/dist/index.cjs",
      "unrelated/dist/data.json",
      "unrelated/src/index.ts",
      ...["@zip.js/zip.js", "electron-updater", "builder-util-runtime", "ajv", "ajv-formats", "js-yaml"].flatMap(
        (name) => [`${name}/package.json`, `${name}/LICENSE`],
      ),
    ]) {
      expect(included(file)).toBe(true)
    }

    expect(included("@zip.js/zip.js/dist", dirStats)).toBe(false)
    expect(included("@zip.js/zip.js/lib", dirStats)).toBe(true)
  }

  for (const item of CLI_BINARIES) {
    const targetFilter = trimFilter(import.meta.dirname, load("prod", item.target))
    const active = nodePtyPackage(item.target)

    for (const candidate of CLI_BINARIES) {
      const pkg = nodePtyPackage(candidate.target)
      const included = targetFilter(path.join(import.meta.dirname, "node_modules", pkg, "lib/index.js"), fileStats)
      expect(included).toBe(pkg === active)
    }
  }
})

// The loader finds its binding beside it or, as an isolated install may lay it out, nested under it.
test.each([
  ["darwin", "arm64", "darwin-arm64", "beside"],
  ["darwin", "x64", "darwin-x64", "beside"],
  ["win32", "arm64", "win32-arm64-msvc", "beside"],
  ["win32", "x64", "win32-x64-msvc", "beside"],
  ["win32", "x64", "win32-x64-msvc", "nested"],
  ["darwin", "arm64", "darwin-arm64", "nested"],
] as const)(
  "packaging %s/%s requires its unpacked preview addon, %s the loader",
  async (platform, arch, binding, layout) => {
    const resources = await realpath(await mkdtemp(path.join(os.tmpdir(), "preview-pack-")))
    const modules = path.join(resources, "app.asar.unpacked/node_modules")
    const name = `@yuuang/ffi-rs-${binding}`
    const pkg = path.join(layout === "nested" ? path.join(modules, "ffi-rs/node_modules") : modules, name)
    const addon = `ffi-rs.${binding}.node`

    try {
      await Bun.write(
        path.join(modules, "ffi-rs/package.json"),
        JSON.stringify({ main: "index.js", optionalDependencies: { [name]: "1.3.7" } }),
      )
      await Bun.write(path.join(modules, "ffi-rs/index.js"), "module.exports = {}")
      await Bun.write(path.join(pkg, "package.json"), JSON.stringify({ main: addon, version: "1.3.7" }))

      if (platform === process.platform && arch === process.arch) {
        const source = createRequire(import.meta.resolve("ffi-rs")).resolve(name)
        await cp(source, path.join(pkg, addon))
        await verifyPreviewBinding(resources, platform, arch)
        // A binding of another version than the loader declares is not the one it was built against.
        await Bun.write(path.join(pkg, "package.json"), JSON.stringify({ main: addon, version: "1.3.2" }))
        await expect(verifyPreviewBinding(resources, platform, arch)).rejects.toThrow(addon)
        await Bun.write(path.join(pkg, "package.json"), JSON.stringify({ main: addon, version: "1.3.7" }))
        await rm(path.join(pkg, addon))
      }

      await expect(verifyPreviewBinding(resources, platform, arch)).rejects.toThrow(addon)
      await Bun.write(path.join(pkg, addon), "not a native library")
      await expect(verifyPreviewBinding(resources, platform, arch)).rejects.toThrow(addon)
    } finally {
      await rm(resources, { recursive: true, force: true })
    }
  },
)

// Linux names an open file through /proc, so a Linux package loads no binding and needs none.
test.each(["arm64", "x64"] as const)("packaging linux/%s needs no preview addon", async (arch) => {
  const resources = await realpath(await mkdtemp(path.join(os.tmpdir(), "preview-pack-")))

  try {
    await verifyPreviewBinding(resources, "linux", arch)
  } finally {
    await rm(resources, { recursive: true, force: true })
  }
})

test("the trimmed Zip.js package can still export compressed logs", async () => {
  const config = load("dev")
  const dir = await mkdtemp(path.join(os.tmpdir(), "opencode-zip-package-"))
  const source = path.dirname(fileURLToPath(import.meta.resolve("@zip.js/zip.js/package.json")))
  const filter = trimFilter(dir, config)

  try {
    await cp(source, dir, {
      recursive: true,
      filter: (file) =>
        filter(path.join(dir, "node_modules/@zip.js/zip.js", path.relative(source, file)), statSync(file)),
    })
    const zip = await import(pathToFileURL(path.join(dir, "index.js")).href)
    const writer = new zip.ZipWriter(new zip.BlobWriter("application/zip"))
    await writer.add("desktop.log", new zip.BlobReader(new Blob(["diagnostic log\n".repeat(100)])))
    const reader = new zip.ZipReader(new zip.BlobReader(await writer.close()))
    const entries = await reader.getEntries()
    expect(entries.map((entry: { filename: string }) => entry.filename)).toEqual(["desktop.log"])
    expect(entries[0].compressionMethod).toBe(8)
    expect(await entries[0].getData(new zip.TextWriter())).toBe("diagnostic log\n".repeat(100))
    await reader.close()
    await zip.terminateWorkers()
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})
