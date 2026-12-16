#!/usr/bin/env bun
import { $ } from "bun"
import { cp, mkdir, readdir, rm } from "node:fs/promises"
import path from "node:path"
import { packagedUpdateConfig } from "./update-config"
import { getCurrentCli, resolveChannel } from "./utils"

// Packages the built app (out/) for OPENCODE_TARGET into dist/desktop at the repository root, unsigned:
// macOS: the .app as a tarball. Windows: the unpacked app in app/, or with OPENCODE_DESKTOP_APP, the NSIS
// installer around that (signed) app. Linux: AppImage, deb and rpm. The release workflow signs afterwards.
const dir = path.resolve(import.meta.dir, "..")

const stage = process.env.RDAI_PACK_STAGE

const out = stage ? path.resolve(stage, "artifacts") : path.resolve(dir, "../../dist/desktop")

const dist = stage ? path.resolve(stage, "builder") : "dist"

const cli = getCurrentCli()

const channel = resolveChannel()

const artifact = (target: string, extension: string) =>
  `${channel === "prod" ? "rdai-desktop" : `rdai-desktop-${channel}`}-${target}-${cli.cpu}.${extension}`

const os =
  new Map([
    ["darwin", "mac"],
    ["win32", "win"],
  ]).get(cli.os) ?? "linux"

const app = process.env.OPENCODE_DESKTOP_APP

const flags = [`--${os}`, `--${cli.cpu}`, "--publish", "never", "--config", "electron-builder.config.ts"]

process.chdir(dir)

const electronDist = process.env.RDAI_ELECTRON_DIST

if (electronDist) {
  const version = (await Bun.file("node_modules/electron/dist/version").text()).trim()
  const archive = `electron-v${version}-${cli.os}-${cli.cpu}.zip`
  const sums = await Bun.file("node_modules/electron/checksums.json").json()
  const file = path.resolve(electronDist, archive)
  const hash = new Bun.CryptoHasher("sha256")

  for await (const chunk of Bun.file(file).stream()) hash.update(chunk)

  if (hash.digest("hex") !== sums[archive]) throw new Error("Electron distribution checksum failed")
  flags.push(`-c.electronDist=${file}`)
}

if (stage) {
  await mkdir(stage)
  flags.push(`-c.directories.output=${dist}`)
}

if (!stage) {
  await rm(dist, { recursive: true, force: true })
  await rm(out, { recursive: true, force: true })
}

await mkdir(out, { recursive: true })

if (app) {
  // The installer uses the channel's icons; the rest of the app is already built and signed.
  await $`bun ./script/copy-icons.ts ${resolveChannel()}`
  await $`bunx electron-builder ${flags} --prepackaged ${app}`
  await cp(path.join(dist, artifact("win", "exe")), path.join(out, artifact("win", "exe")))
}

if (!app && os === "linux") {
  await $`bunx electron-builder ${flags}`
  const files = (await readdir(dist)).filter((file) => /\.(AppImage|deb|rpm)$/.test(file))
  await Promise.all(files.map((file) => cp(path.join(dist, file), path.join(out, file))))
}

if (!app && os === "mac") {
  await $`bunx electron-builder ${flags} --dir -c.mac.identity=null`
  const parent = path.join(dist, cli.cpu === "arm64" ? "mac-arm64" : "mac")
  const bundles = (await readdir(parent)).filter((file) => file.endsWith(".app"))

  if (bundles.length !== 1) throw new Error(`Expected one .app bundle in ${parent}, found ${bundles.join(", ")}`)
  await writeUpdateConfig(path.join(parent, bundles[0], "Contents", "Resources"))
  await $`tar -cf ${path.join(out, artifact("mac", "app.tar"))} -C ${parent} ${bundles[0]}`
}

if (!app && os === "win") {
  await $`bunx electron-builder ${flags} --dir`
  const unpacked = path.join(dist, cli.cpu === "arm64" ? "win-arm64-unpacked" : "win-unpacked")
  await writeUpdateConfig(path.join(unpacked, "resources"))
  await cp(unpacked, path.join(out, "app"), { recursive: true })
}

// --dir omits the updater file. Write it before signing. JSON is a YAML subset and lets
// the packaged main process validate the same configuration without a second YAML parser.
async function writeUpdateConfig(resources: string) {
  const config = packagedUpdateConfig(channel, cli.os, process.env)

  if (!config) return

  if (cli.os === "darwin" && process.env.RDAI_APP_SIGNED === "1") {
    const arch = cli.cpu === "arm64" ? "arm64" : "x86_64"
    await $`xcrun clang -arch ${arch} -mmacosx-version-min=12.0 -Os script/swap-macos.c -o ${path.join(resources, "rdai-swap")}`
    await cp("../../.github/release/blockmap.mjs", path.join(resources, "blockmap.mjs"))
  }

  await Bun.write(path.join(resources, "app-update.yml"), JSON.stringify(config) + "\n")
}
