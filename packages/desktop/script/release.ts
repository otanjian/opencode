#!/usr/bin/env bun
import { copyFile, mkdir, mkdtemp, rename, rm } from "node:fs/promises"
import { createPrivateKey } from "node:crypto"
import { homedir } from "node:os"
import { parseArgs } from "node:util"
import path from "node:path"
import { updateArtifact, updateSource, updateVersion } from "@opencode/util/desktop-update"
import { verifyWindowsSignature } from "@opencode/util/windows-signature"
import { getCurrentCli } from "./utils"
import { digests, writeFeed } from "./release-assets"
import { engineFiles } from "../src/shared/engine-files"

const options = parseArgs({
  options: {
    version: { type: "string" },
    target: { type: "string", multiple: true },
    notes: { type: "string" },
    feed: { type: "string" },
    manual: { type: "boolean" },
    "app-signed": { type: "boolean" },
    "test-sign": { type: "boolean" },
  },
}).values

const desktop = path.resolve(import.meta.dir, "..")

const root = path.resolve(desktop, "../..")

const version = options.version

const channel = version?.includes("-beta.") ? "beta" : "prod"

const feed = options.feed ?? (channel === "prod" ? "rdai-stable-updates" : "rdai-beta-updates")

const manual = !!options.manual

const appSigned = !!options["app-signed"]

const cross = manual || appSigned

const targets = cross ? ["darwin-arm64", "darwin-x64", "windows-x64"] : (options.target ?? [getCurrentCli().target])

const mac = process.platform === "darwin"

const preview = !!options["test-sign"]

if (!version || !updateVersion(channel, version)) throw new Error("Pass --version X.Y.Z or X.Y.Z-beta.N")

if (!options.notes) throw new Error("Pass --notes <release-notes.txt>")

const notes = new TextDecoder("utf-8", { fatal: true }).decode(await Bun.file(options.notes).bytes()).trim()

if (!notes || notes.includes("\uFFFD")) throw new Error("Provide non-empty UTF-8 release notes")

if (cross && (!mac || preview || channel !== "prod" || options.feed || options.target || (manual && appSigned)))
  throw new Error("Choose --manual or --app-signed on macOS with a stable version and no feed, target or test identity")

if (
  !cross &&
  (!["darwin", "win32"].includes(process.platform) || targets.some((t) => getCurrentCli(t).os !== process.platform))
)
  throw new Error("Run the release on its native macOS or Windows host")

if (new Set(targets).size !== targets.length) throw new Error("Duplicate release target")

if (
  preview &&
  (!mac ||
    channel !== "beta" ||
    !feed.startsWith("rdai-beta-updates-") ||
    !process.env.RDAI_TEST_IDENTITY ||
    process.env.RDAI_TEST_IDENTITY === "-" ||
    !process.env.RDAI_MAC_KEYCHAIN)
)
  throw new Error("Test signing requires a separate beta feed, RDAI_MAC_KEYCHAIN and RDAI_TEST_IDENTITY")

if (!cross && !preview && mac && (!process.env.RDAI_NOTARY_PROFILE || !process.env.RDAI_MAC_KEYCHAIN))
  throw new Error("Set RDAI_MAC_KEYCHAIN with a Developer ID Application identity and RDAI_NOTARY_PROFILE")

if (
  !mac &&
  (!process.env.RDAI_WINDOWS_PUBLISHER?.trim() || !/^[a-fA-F0-9]{40}$/.test(process.env.RDAI_WINDOWS_CERT_SHA1 ?? ""))
)
  throw new Error("Set RDAI_WINDOWS_PUBLISHER and RDAI_WINDOWS_CERT_SHA1 from the code signing certificate")

const url = updateSource(channel, feed)

const releases = path.join(root, "dist", "rdai", version)

const output = path.join(releases, appSigned ? "app-signed" : manual ? "manual" : mac ? "mac" : "win")

const key = appSigned
  ? createPrivateKey(await Bun.file(path.join(homedir(), ".config/rdai-desktop/keys/release-ed25519.pem")).text())
  : undefined

await mkdir(releases, { recursive: true })

if (await Bun.file(path.join(output, appSigned ? "mac" : "", "release.json")).exists())
  throw new Error(`Release already built in ${output}`)

const work = await mkdtemp(path.join(releases, ".build-"))

const bundle = path.join(work, "release")

const env = {
  ...process.env,
  OPENCODE_CHANNEL: channel === "prod" ? "latest" : channel,
  OPENCODE_RSM_DESKTOP: "1",
  OPENCODE_VERSION: version,
  OPENCODE_DRY_RUN: String(cross || preview),
  OPENCODE_DESKTOP_APP: "",
  RDAI_CLI_DIR: path.join(work, "cli"),
  RDAI_MANUAL_UPDATES: manual ? "1" : "",
  RDAI_APP_SIGNED: appSigned ? "1" : "",
  RDAI_UPDATE_FEED: manual ? "" : feed,
  RDAI_RELEASE_NOTES: notes,
  RDAI_TEST_IDENTITY: preview ? process.env.RDAI_TEST_IDENTITY : "",
  CSC_IDENTITY_AUTO_DISCOVERY: mac ? "false" : "true",
}

async function run(cwd: string, cmd: string[], overrides: Record<string, string> = {}) {
  const child = Bun.spawn(cmd, { cwd, env: { ...env, ...overrides }, stdout: "inherit", stderr: "inherit" })

  if ((await child.exited) !== 0) throw new Error(`Release command failed: ${cmd[0]}`)
}

function verifyWindows(file: string) {
  return verifyWindowsSignature(file, process.env.RDAI_WINDOWS_PUBLISHER!.trim(), process.env.RDAI_WINDOWS_CERT_SHA1)
}

try {
  const names: string[] = []

  for (const target of targets) {
    const cli = getCurrentCli(target)
    const darwin = cli.os === "darwin"
    const artifacts = appSigned ? path.join(bundle, darwin ? "mac" : "win") : bundle
    await mkdir(artifacts, { recursive: true })
    const files = engineFiles(cli.os)
    const name = `${darwin ? "mac" : "win"}-${cli.cpu}`
    const stage = path.join(work, name)
    const params = { OPENCODE_TARGET: target, RDAI_PACK_STAGE: stage }
    const prefix = channel === "prod" ? "rdai-desktop" : "rdai-desktop-beta"
    const payload = path.join(stage, "artifacts")
    await run(
      path.join(root, "packages/cli"),
      ["bun", "run", "build", "--skip-install", "--skip-web-ui", `--outdir=${env.RDAI_CLI_DIR}`],
      { OPENCODE_TARGET: cli.package.replace("@opencode/cli-", "") },
    )
    await run(desktop, ["bun", "run", "build"], params)

    if ((await Bun.file(path.join(desktop, "resources", files.version)).text()).trim() !== version)
      throw new Error("Bundled CLI does not match desktop version")
    await run(desktop, ["bun", "run", "pack"], params)

    if (darwin) {
      const archive = path.join(stage, `opencode-desktop-${name}.app.tar`)
      await rename(path.join(payload, `${prefix}-${name}.app.tar`), archive)
      await run(root, ["bash", ".github/release/sign-desktop-macos.sh", payload, archive], params)

      for (const ext of manual ? ["dmg"] : ["dmg", "zip"])
        await copyFile(
          path.join(payload, `opencode-desktop-${name}.${ext}`),
          path.join(artifacts, updateArtifact(version, name, ext)),
        )
    }

    if (!darwin) {
      const app = path.join(payload, "app")
      const stageInstaller = stage + "-installer"

      if (!cross) {
        await verifyWindows(path.join(app, channel === "prod" ? "RDAI.exe" : "RDAI Beta.exe"))
        await verifyWindows(path.join(app, "resources", files.engine))
        await verifyWindows(path.join(app, "resources", files.pty))
      }

      await run(desktop, ["bun", "run", "pack"], {
        ...params,
        RDAI_PACK_STAGE: stageInstaller,
        OPENCODE_DESKTOP_APP: app,
      })
      const installer = path.join(stageInstaller, "artifacts", `${prefix}-${name}.exe`)

      if (!cross) await verifyWindows(installer)
      await copyFile(installer, path.join(artifacts, updateArtifact(version, name, "exe")))
    }

    if (manual) {
      const filename = updateArtifact(version, name, darwin ? "dmg" : "exe")
      const asset = path.join(artifacts, filename)
      await Bun.write(asset + ".sha256", (await digests(asset)).sha256 + "  " + filename + "\n")
      continue
    }

    await run(root, [
      "node",
      ".github/release/blockmap.mjs",
      path.join(artifacts, updateArtifact(version, name, darwin ? "zip" : "exe")),
    ])
    names.push(name)
  }

  for (const platform of appSigned ? ["mac", "win"] : [""]) {
    const artifacts = path.join(bundle, platform)
    const targets = names.filter((name) => name.startsWith(platform))

    const report = manual
      ? { version, manual, notes }
      : {
          version,
          targets,
          channel,
          feed,
          url,
          preview,
          manifest: await writeFeed(artifacts, version, targets, notes, key),
        }

    await Bun.write(path.join(artifacts, "release.json"), JSON.stringify(report, null, 2) + "\n")
  }

  await rename(bundle, output)
  console.log(`RDAI release ready in ${output}`)
} finally {
  await rm(work, { recursive: true, force: true })
}
