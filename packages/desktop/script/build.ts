#!/usr/bin/env bun
import { $ } from "bun"
import { chmod, copyFile, exists } from "node:fs/promises"
import path from "node:path"
import { copyBuiltCliToResources, downloadCliToResources, getCurrentCli, resolveChannel } from "./utils"
import { digests } from "./release-assets"
import { verifyBundles } from "./verify-bundles"
import { resolveOpencodePty } from "../../cli/script/opencode-pty"
import { engineFiles } from "../src/shared/engine-files"

// Prepares resources/ (icons, metainfo, the bundled CLI) for OPENCODE_CHANNEL and builds the app into out/.
// The CLI comes from ../cli/dist when it holds the target; otherwise dev downloads the published dev CLI,
// beta the beta CLI, and prod fails.
const dir = path.resolve(import.meta.dir, "..")

const cli = path.resolve(dir, process.env.RDAI_CLI_DIR ?? "../cli/dist")

const channel = resolveChannel()

process.chdir(dir)

await $`bun ./script/copy-icons.ts ${channel}`

await $`bun ./script/copy-metainfo.ts ${channel}`

const target = getCurrentCli()

const built = await exists(path.join(cli, target.package.replace("@opencode/", "")))

if ((channel === "prod" || process.env.RDAI_UPDATE_FEED) && !built)
  throw new Error(`Production desktop builds bundle the CLI from ${cli}; build it first`)

if (built) await copyBuiltCliToResources(cli)

if (!built) await downloadCliToResources(channel === "beta" ? "beta" : undefined)

// Resolve exactly the same native asset as the CLI build, including the signed Windows override.
const pty = await resolveOpencodePty({ platform: target.os, arch: target.cpu })

if (!pty) throw new Error(`No PTY for ${target.target}`)

const helper = path.join(dir, "resources", engineFiles(target.os).pty)

await copyFile(pty.source, helper)

if (target.os !== "win32") await chmod(helper, 0o755)

// Two stable installers can carry different engines under the same public version.
if (channel === "prod")
  process.env.RDAI_ENGINE_BUILD = (
    await digests(path.join(dir, "resources", engineFiles(target.os).engine))
  ).sha256.slice(0, 16)

await $`bunx electron-vite build`

await verifyBundles(path.join(dir, "out"))
