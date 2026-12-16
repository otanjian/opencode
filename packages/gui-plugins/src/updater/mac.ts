import { execFile } from "node:child_process"
import { existsSync } from "node:fs"
import { copyFile, mkdtemp, rename, rm, rmdir } from "node:fs/promises"
import { dirname, join, resolve } from "node:path"
import { promisify } from "node:util"
import { Worker } from "node:worker_threads"
import { app } from "electron"
import pkg from "electron-updater"
import type { DownloadUpdateOptions } from "electron-updater/out/AppUpdater.js"
import { ElectronHttpExecutor } from "electron-updater/out/electronHttpExecutor.js"

const run = promisify(execFile)

// Share the block downloader with NSIS without creating a Squirrel feed or arming a native update on quit.
export class MacDownload extends pkg.AppUpdater {
  constructor() {
    super(null)
  }

  protected doDownloadUpdate(options: DownloadUpdateOptions) {
    const provider = options.updateInfoAndProvider.provider
    const file = provider.resolveFiles(options.updateInfoAndProvider.info)[0]

    return this.executeDownload({
      fileExtension: "zip",
      fileInfo: file,
      downloadUpdateOptions: options,
      task: async (dest, request) => {
        const cache = this.downloadedUpdateHelper?.cacheDir

        if (cache && !options.disableDifferentialDownload) {
          const ready = await seed(cache).catch((error) => {
            this._logger.warn(`Cannot prepare differential download: ${error}`)

            return false
          })

          if (ready && !(await this.differentialDownloadInstaller(file, options, dest, provider, "update.zip"))) return
        }

        await new ElectronHttpExecutor().download(file.url, dest, request)
      },
      done: async (event) => this.dispatchUpdateDownloaded(event),
    })
  }

  async quitAndInstall(_silent = true, runAfter = true) {
    const cache = this.downloadedUpdateHelper
    const version = this.updateInfoAndProvider?.info.version

    if (!cache?.file || !version) throw new Error("No verified macOS update")

    const current = resolve(process.resourcesPath, "../..")
    const dir = await mkdtemp(join(dirname(current), ".rdai-update-"))
    const next = join(dir, "RDAI.app")
    const swap = join(process.resourcesPath, "rdai-swap")
    const exe = process.execPath

    try {
      await run("/usr/bin/ditto", ["-x", "-k", cache.file, dir])
      const plist = join(next, "Contents/Info.plist")

      const read = async (key: string) =>
        (await run("/usr/bin/plutil", ["-extract", key, "raw", "-o", "-", plist])).stdout.trim()

      if (
        (await read("CFBundleIdentifier")) !== "cn.com.rsmxm.rongdaai" ||
        (await read("CFBundleShortVersionString")) !== version
      )
        throw new Error("Unexpected RDAI application or version")
      await run("/usr/bin/codesign", ["--verify", "--deep", "--strict", next])
      await run(swap, [current, next])
    } catch (error) {
      await rm(dir, { recursive: true, force: true })
      throw error
    }

    try {
      if (runAfter) app.relaunch({ execPath: exe })
    } catch (error) {
      await run(join(next, "Contents/Resources/rdai-swap"), [current, next])
      await rm(dir, { recursive: true, force: true })
      throw error
    }

    // If the cache is on a different volume leave the old app beside the new one for recovery.
    const previous = join(cache.cacheDir, "previous.bundle")
    await rm(previous, { recursive: true, force: true })
      .then(() => rename(next, previous))
      .then(() => rmdir(dir))
      .catch((error) => this._logger.warn(String(error)))
    await copyFile(cache.file, join(cache.cacheDir, "update.zip")).catch((error) => this._logger.warn(String(error)))
    app.quit()
  }
}

// A first install from a DMG has no cached ZIP. Map the actual local bytes, including their metadata.
async function seed(cache: string) {
  const previous = join(cache, "update.zip")
  const map = join(cache, "current.blockmap")

  if (existsSync(previous) && existsSync(map)) return true
  const dir = await mkdtemp(join(cache, "seed-"))
  const file = join(dir, "update.zip")

  try {
    await run("/usr/bin/ditto", [
      "-c",
      "-k",
      "--sequesterRsrc",
      "--keepParent",
      resolve(process.resourcesPath, "../.."),
      file,
    ])
    await new Promise<void>((accept, reject) => {
      const worker = new Worker(join(process.resourcesPath, "blockmap.mjs"), { argv: [file] })
      worker.once("error", reject)
      worker.once("exit", (code) => (code === 0 ? accept() : reject(new Error("Blockmap failed"))))
    })
    await rename(file, previous)
    await rename(file + ".blockmap", map)

    return true
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}
