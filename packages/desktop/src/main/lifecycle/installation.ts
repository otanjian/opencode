import { app, type BrowserWindow } from "electron"
import { StorageFlush } from "../../shared/ipc-rpc/events"
import { emitIpcEvent } from "../ipc-events"
import { nativeT } from "../native/translations"
import { SidecarCredentials } from "../service/sidecar-credentials"
import { requestFlush } from "../storage/flush"
import { cancelUpgrade, prepareUpgrade, serviceDatabase } from "../storage/upgrade"
import { getRendererWindows } from "../windows"
import { tasksIdle } from "./tasks"

async function checkTasks() {
  const idle = await tasksIdle(SidecarCredentials.connected()).catch((cause) => {
    throw new Error(nativeT("desktop.upgrade.unavailable"), { cause })
  })

  if (!idle) throw new Error(nativeT("desktop.upgrade.busy"))
}

export async function prepareInstallation(windows: BrowserWindow[], flush: () => void, install: () => Promise<void>) {
  await checkTasks()
  const root = app.getPath("userData")

  try {
    await Promise.all(
      windows.map((win) => {
        const sender = win.webContents

        return requestFlush(sender.id, (id) => emitIpcEvent(sender, new StorageFlush({ id })))
      }),
    )
    flush()
    await prepareUpgrade(root, app.getVersion(), serviceDatabase())
  } catch (cause) {
    throw new Error(nativeT("desktop.upgrade.unsaved"), { cause })
  }

  try {
    // Backups may take time. Check the live endpoints again before plugins are suspended.
    await checkTasks()

    if (getRendererWindows().some((win) => !windows.includes(win))) throw new Error(nativeT("desktop.upgrade.unsaved"))
    flush()
    await install()
  } catch (error) {
    await cancelUpgrade(root)
    throw error
  }
}
