import { mkdtemp, rename, rm } from "node:fs/promises"
import { basename, join } from "node:path"
import { app, session, shell, type DownloadItem, type Session } from "electron"
import { Effect } from "effect"
import type { Platform } from "./machine"
import { selectInstaller, trustReleaseCertificate, verifyInstaller, type Feed } from "./source"

export function make(
  feed: Extract<Feed, { manual: true }>,
  version: string,
  signal: AbortSignal,
  progress: (percent: number) => void,
): Platform {
  const client = session.fromPartition("rdai-manual-updates", { cache: false })
  const cpu = feed.os === "darwin" && app.runningUnderARM64Translation ? "arm64" : process.arch
  let selected: string | undefined

  client.setCertificateVerifyProc(({ hostname, errorCode, certificate }, respond) => {
    respond(trustReleaseCertificate(hostname, errorCode, certificate) ? 0 : -3)
  })
  client.webRequest.onBeforeRequest(({ url }, respond) => {
    respond({ cancel: url !== feed.manifest && url !== selected && url !== selected + ".sha256" })
  })
  signal.addEventListener(
    "abort",
    () => {
      client.setCertificateVerifyProc(null)
      client.webRequest.onBeforeRequest(null)
    },
    { once: true },
  )

  const get = async (url: string, abort: AbortSignal) => {
    const response = await client.fetch(url, {
      credentials: "omit",
      redirect: "error",
      cache: "no-store",
      signal: abort,
    })

    if (response.status !== 200) throw new Error(`RDAI update request failed (${response.status})`)

    return response
  }

  const unavailable = Effect.fail(new Error("Manual downloads cannot install automatically"))

  return {
    stageUpdate: () => unavailable,
    installAndRestart: unavailable,
    checkForUpdate: Effect.tryPromise(async (abort) => {
      selected = undefined
      const response = await get(feed.manifest, abort)
      const installer = selectInstaller(feed, await response.text(), version, cpu)
      selected = installer?.url

      return installer
    }),
    externalInstall: (url) =>
      Effect.tryPromise(async (abort) => {
        if (url !== selected) throw new Error("No RDAI installer selected")
        progress(0)
        const response = await get(url + ".sha256", abort)
        const checksum = await response.text()
        const name = basename(url)
        const dir = await mkdtemp(join(app.getPath("downloads"), "RDAI-"))
        const partial = join(dir, name + ".part")
        const path = join(dir, name)

        try {
          await download(client, url, partial, abort, progress)
          await verifyInstaller(partial, name, checksum)
          abort.throwIfAborted()
          await rename(partial, path)
        } finally {
          await rm(partial, { force: true })
        }

        abort.throwIfAborted()
        progress(100)
        shell.showItemInFolder(path)
      }),
  }
}

// Use Chromium's download manager so the OS retains its normal downloaded-file protections.
async function download(
  client: Session,
  url: string,
  path: string,
  signal: AbortSignal,
  progress: (percent: number) => void,
) {
  signal.throwIfAborted()
  const result = Promise.withResolvers<void>()
  const cancel = () => result.reject(signal.reason)

  const start = (event: Electron.Event, item: DownloadItem) => {
    if (item.getURL() !== url || item.getURLChain().length !== 1) {
      event.preventDefault()

      return result.reject(new Error("Unexpected RDAI installer redirect"))
    }

    item.setSavePath(path)
    const stop = () => item.cancel()
    signal.addEventListener("abort", stop, { once: true })
    item.on("updated", () => {
      const size = item.getTotalBytes()

      if (size > 0) progress(Math.min(99, Math.floor((100 * item.getReceivedBytes()) / size)))
    })
    item.once("done", (_, state) => {
      signal.removeEventListener("abort", stop)

      if (state === "completed") return result.resolve()
      result.reject(new Error(`RDAI installer download ${state}`))
    })
  }

  client.once("will-download", start)
  client.webRequest.onErrorOccurred((details) => {
    if (details.url === url) result.reject(new Error(details.error))
  })
  signal.addEventListener("abort", cancel, { once: true })

  try {
    client.downloadURL(url)
    await result.promise
  } finally {
    client.removeListener("will-download", start)
    client.webRequest.onErrorOccurred(null)
    signal.removeEventListener("abort", cancel)
  }
}
