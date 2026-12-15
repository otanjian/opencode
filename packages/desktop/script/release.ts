#!/usr/bin/env bun
import { copyFile, mkdir, mkdtemp, rename, rm } from "node:fs/promises"
import { parseArgs } from "node:util"
import path from "node:path"
import { updateArtifact, updateSource, updateVersion } from "@opencode/util/desktop-update"
import { verifyWindowsSignature } from "@opencode/util/windows-signature"
import { getCurrentCli } from "./utils"
import { writeFeed } from "./release-assets"
import { engineFiles } from "../src/shared/engine-files"

const options = parseArgs({
  options: {
    version: { type: "string" },
    target: { type: "string", multiple: true },
    notes: { type: "string" },
    feed: { type: "string" },
    "test-sign": { type: "boolean" },
  },
}).values

const desktop = path.resolve(import.meta.dir, "..")

const root = path.resolve(desktop, "../..")

const version = options.version

const channel = version?.includes("-beta.") ? "beta" : "prod"

const feed = options.feed ?? (channel === "prod" ? "rdai-stable-updates" : "rdai-beta-updates")

const targets = options.target ?? [getCurrentCli().target]

const mac = process.platform === "darwin"

const preview = !!options["test-sign"]

if (!version || !updateVersion(channel, version)) throw new Error("Pass --version X.Y.Z or X.Y.Z-beta.N")

if (!options.notes) throw new Error("Pass --notes <release-notes.txt>")

const notes = new TextDecoder("utf-8", { fatal: true }).decode(await Bun.file(options.notes).bytes()).trim()

if (!notes || notes.includes("\uFFFD")) throw new Error("Provide non-empty UTF-8 release notes")

if (!["darwin", "win32"].includes(process.platform) || targets.some((t) => getCurrentCli(t).os !== process.platform))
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

if (!preview && mac && (!process.env.RDAI_NOTARY_PROFILE || !process.env.RDAI_MAC_KEYCHAIN))
  throw new Error("Set RDAI_MAC_KEYCHAIN with a Developer ID Application identity and RDAI_NOTARY_PROFILE")

if (
  !mac &&
  (!process.env.RDAI_WINDOWS_PUBLISHER?.trim() || !/^[a-fA-F0-9]{40}$/.test(process.env.RDAI_WINDOWS_CERT_SHA1 ?? ""))
)
  throw new Error("Set RDAI_WINDOWS_PUBLISHER and RDAI_WINDOWS_CERT_SHA1 from the code signing certificate")

const url = updateSource(channel, feed)

const releases = path.join(root, "dist", "rdai", version)

const output = path.join(releases, mac ? "mac" : "win")

await mkdir(releases, { recursive: true })

if (await Bun.file(path.join(output, "release.json")).exists()) throw new Error(`Release already built in ${output}`)

const work = await mkdtemp(path.join(releases, ".build-"))

const artifacts = path.join(work, "release")

await mkdir(artifacts)

const env = {
  ...process.env,
  OPENCODE_CHANNEL: channel === "prod" ? "latest" : channel,
  OPENCODE_RSM_DESKTOP: "1",
  OPENCODE_VERSION: version,
  OPENCODE_DRY_RUN: String(preview),
  OPENCODE_DESKTOP_APP: "",
  RDAI_CLI_DIR: path.join(work, "cli"),
  RDAI_UPDATE_FEED: feed,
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
    const files = engineFiles(cli.os)
    const name = `${mac ? "mac" : "win"}-${cli.cpu}`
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

    if (mac) {
      const archive = path.join(stage, `opencode-desktop-${name}.app.tar`)
      await rename(path.join(payload, `${prefix}-${name}.app.tar`), archive)
      await run(root, ["bash", ".github/release/sign-desktop-macos.sh", payload, archive], params)

      for (const ext of ["dmg", "zip"])
        await copyFile(
          path.join(payload, `opencode-desktop-${name}.${ext}`),
          path.join(artifacts, updateArtifact(version, name, ext)),
        )
    }

    if (!mac) {
      const app = path.join(payload, "app")
      const stageInstaller = stage + "-installer"
      await verifyWindows(path.join(app, channel === "prod" ? "RDAI.exe" : "RDAI Beta.exe"))
      await verifyWindows(path.join(app, "resources", files.engine))
      await verifyWindows(path.join(app, "resources", files.pty))
      await run(desktop, ["bun", "run", "pack"], {
        ...params,
        RDAI_PACK_STAGE: stageInstaller,
        OPENCODE_DESKTOP_APP: app,
      })
      const installer = path.join(stageInstaller, "artifacts", `${prefix}-${name}.exe`)
      await verifyWindows(installer)
      await copyFile(installer, path.join(artifacts, updateArtifact(version, name, "exe")))
    }

    await run(root, [
      "node",
      ".github/release/blockmap.mjs",
      path.join(artifacts, updateArtifact(version, name, mac ? "zip" : "exe")),
    ])
    names.push(name)
  }

  const manifest = await writeFeed(artifacts, version, names, notes)
  const report = { version, targets: names, channel, feed, url, preview, manifest }
  await Bun.write(path.join(artifacts, "release.json"), JSON.stringify(report, null, 2) + "\n")
  await rename(artifacts, output)
  console.log(`RDAI release ready in ${output}`)
} finally {
  await rm(work, { recursive: true, force: true })
}
