import { app, autoUpdater } from "electron"
import pkg from "electron-updater"
import { Effect } from "effect"
import { verifyWindowsSignature } from "@opencode/util/windows-signature"
import type { Platform } from "./machine"
import { MacDownload } from "./mac"
import { allowedRequest, selectUpdate, trustReleaseCertificate, verifyDownload, type Feed } from "./source"

export const make = Effect.fn("Updater.platform")(function* (
  feed: Feed,
  options: {
    readonly progress: (percent: number) => void
    readonly runAfter: () => boolean
    readonly signal: AbortSignal
  },
) {
  const client = feed.appSigned && process.platform === "darwin" ? new MacDownload() : pkg.autoUpdater
  const runFork = Effect.runForkWith(yield* Effect.context())
  const cpu = app.runningUnderARM64Translation ? "arm64" : process.arch
  const current = feed.artifact(app.getVersion(), cpu)

  type File = ReturnType<typeof selectUpdate>

  type Download = { next?: File; staged?: { file: File; path: string } }

  const download: Download = {}

  client.logger = {
    info: (...args) => runFork(Effect.logInfo(...args)),
    warn: (...args) => runFork(Effect.logWarning(...args)),
    error: (...args) => runFork(Effect.logError(...args)),
    debug: (...args) => runFork(Effect.logDebug(...args)),
  }
  client.channel = "latest"
  client.requestHeaders = { "User-Agent": `RDAI/${app.getVersion()} (${feed.channel})` }
  client.allowPrerelease = feed.channel !== "prod"
  client.allowDowngrade = false
  client.disableWebInstaller = true
  client.autoDownload = false
  // Both exit paths must wait for the host's task, storage and backup checks. In particular, fetching
  // the ZIP with Squirrel earlier would arm an unconditional installation on the next quit.
  client.autoInstallOnAppQuit = false

  if (!feed.appSigned && process.platform === "win32" && client instanceof pkg.NsisUpdater) {
    client.verifyUpdateCodeSignature = async (publishers, file) => {
      if (!feed.publisher || !publishers.includes(feed.publisher)) return "Missing RDAI publisher"
      await verifyWindowsSignature(file, feed.publisher)

      return null
    }
  }

  client.netSession.setCertificateVerifyProc(({ hostname, errorCode, certificate }, respond) => {
    respond(trustReleaseCertificate(hostname, errorCode, certificate) ? 0 : -3)
  })
  const requests = client.netSession.webRequest
  requests.onBeforeRequest((details, respond) => {
    respond({ cancel: !allowedRequest(details.url, feed.manifest, current, download.next?.url) })
  })

  const transfer = { bytes: 0, ranges: 0, full: 0 }
  requests.onCompleted((response) => {
    if (response.url !== download.next?.url) return

    const length = Object.entries(response.responseHeaders ?? {}).find(
      ([key]) => key.toLowerCase() === "content-length",
    )

    if (response.statusCode === 206) transfer.ranges++

    if (response.statusCode === 200) transfer.full++
    transfer.bytes += Number(length?.[1][0]) || 0
  })

  const progress = (info: { percent: number }) => {
    if (Number.isFinite(info.percent)) options.progress(Math.min(100, Math.max(0, Math.floor(info.percent))))
  }

  client.on("download-progress", progress)
  options.signal.addEventListener(
    "abort",
    () => {
      client.removeListener("download-progress", progress)
      client.netSession.setCertificateVerifyProc(null)
      requests.onBeforeRequest(null)
      requests.onCompleted(null)
    },
    { once: true },
  )

  const verify = async () => {
    const staged = download.staged

    if (!staged) throw new Error("No RDAI update has been staged")
    await verifyDownload(staged.path, staged.file)

    if (!feed.appSigned && process.platform === "win32") {
      if (!(client instanceof pkg.NsisUpdater) || !feed.publisher) throw new Error("Missing RDAI publisher")
      const error = await client.verifyUpdateCodeSignature([feed.publisher], staged.path)

      if (error !== null) throw new Error("RDAI update publisher verification failed")
    }
  }

  const stageUpdate: Platform["stageUpdate"] = (stage) =>
    Effect.tryPromise({
      try: async () => {
        const file = download.next

        if (!file) throw new Error("No RDAI update selected")
        client.disableDifferentialDownload =
          !stage.differential || (process.platform === "win32" && app.runningUnderARM64Translation)
        transfer.bytes = transfer.ranges = transfer.full = 0
        options.progress(0)
        // The macOS local proxy resolves downloadUpdate with an empty array. Its event carries the actual path.

        const received = (event: { downloadedFile: string }) => {
          download.staged = { file, path: event.downloadedFile }
        }

        client.once("update-downloaded", received)

        try {
          await client.downloadUpdate()
        } finally {
          client.removeListener("update-downloaded", received)
        }

        if (download.staged?.file !== file) throw new Error("RDAI update download did not finish")
        await verify()
        runFork(Effect.logInfo("RDAI update verified", { ...transfer, size: file.size, url: file.url }))
      },
      catch: (error) => error,
    })

  const handoff = Effect.callback<void, Error>((resume) => {
    const cleanup = () => {
      autoUpdater.removeListener("before-quit-for-update", started)
      autoUpdater.removeListener("update-downloaded", installMac)
      client.removeListener("error", fail)
    }

    const started = () => {
      cleanup()
      resume(Effect.void)
    }

    const fail = (error: Error) => {
      cleanup()
      resume(Effect.fail(error))
    }

    const run = options.runAfter()

    const installMac = () => {
      if (run) return autoUpdater.quitAndInstall()
      started()
      app.quit()
    }

    autoUpdater.once("before-quit-for-update", started)
    client.once("error", fail)

    try {
      if (process.platform === "darwin") {
        // Native Squirrel extracts the ZIP and verifies the installed app's signing requirement.
        autoUpdater.once("update-downloaded", installMac)
        autoUpdater.checkForUpdates()
      } else client.quitAndInstall(true, run)
    } catch (error) {
      fail(error instanceof Error ? error : new Error(String(error)))
    }

    return Effect.sync(cleanup)
  }).pipe(
    Effect.timeoutOrElse({
      duration: "2 minutes",
      orElse: () => Effect.fail(new Error("Update installation did not start")),
    }),
  )

  return {
    checkForUpdate: Effect.tryPromise({
      try: async () => {
        const result = await client.checkForUpdates()

        if (!result?.isUpdateAvailable) return
        const info = result.updateInfo
        const file = selectUpdate(feed, info, cpu)
        info.files.splice(0, info.files.length, file)
        download.next = file

        return { mode: "restart", version: info.version, confirm: feed.appSigned } as const
      },
      catch: (error) => error,
    }),
    stageUpdate,
    installAndRestart: Effect.tryPromise(verify).pipe(
      Effect.andThen(
        client instanceof MacDownload
          ? Effect.tryPromise(() => client.quitAndInstall(true, options.runAfter()))
          : handoff,
      ),
    ),
  } satisfies Platform
})
