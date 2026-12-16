import path from "node:path"
import { brandChannel, type BrandChannel } from "@opencode/util/brand"

export type Channel = BrandChannel

// Unpackaged dev runs keep the dev profile directory (`appID`), but use a separate Windows
// AppUserModelID: Electron writes a Start Menu `Electron.lnk` with the active AUMID on the first
// toast, which would otherwise shadow the installed RDAI Dev shortcut and route its toast clicks
// to bare `electron.exe`.
const LOCAL_APP_USER_MODEL_ID = brandChannel("local").appID

export function resolveIdentity(channel: Channel, packaged: boolean) {
  const identity = brandChannel(packaged ? channel : "dev")

  return {
    appName: identity.displayName,
    appID: identity.appID,
    appUserModelID: packaged ? identity.appID : LOCAL_APP_USER_MODEL_ID,
    // A local build keeps the dev profile and window identity, but its public links belong to the local channel.
    scheme: brandChannel(channel).scheme,
  }
}

export function authorizationReturnUrl(channel: Channel, window: string, handler: string) {
  const identity = brandChannel(channel)

  if (handler !== identity.displayName) return

  return `${identity.scheme}://console/authorized?window=${encodeURIComponent(window)}`
}

export function isCollidingDevShortcut(
  shortcut: { readonly appUserModelId?: string; readonly target: string },
  appUserModelID: string,
  execPath: string,
) {
  if (!shortcut.appUserModelId) return false

  if (shortcut.appUserModelId.toLowerCase() !== appUserModelID.toLowerCase()) return false

  return path.win32.normalize(shortcut.target).toLowerCase() !== path.win32.normalize(execPath).toLowerCase()
}
