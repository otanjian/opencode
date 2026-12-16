import { expect, test } from "bun:test"
import { authorizationReturnUrl, isCollidingDevShortcut, resolveIdentity } from "./identity"

test("the browser can open a registered RDAI even from a different verification process", () => {
  expect(authorizationReturnUrl("prod", "main tab", "RDAI")).toBe("rongdaai://console/authorized?window=main%20tab")
  expect(authorizationReturnUrl("dev", "test", "RDAI Dev")).toBe("rongdaai-dev://console/authorized?window=test")
  expect(authorizationReturnUrl("beta", "test", "RDAI Beta")).toBe("rongdaai-beta://console/authorized?window=test")

  for (const handler of ["微信开发者工具", "Electron", "RDAI Dev", ""])
    expect(authorizationReturnUrl("prod", "main", handler)).toBeUndefined()
})

test.each([
  {
    channel: "dev",
    packaged: true,
    appName: "RDAI Dev",
    appID: "cn.com.rsmxm.rongdaai.dev",
    appUserModelID: "cn.com.rsmxm.rongdaai.dev",
    scheme: "rongdaai-dev",
  },
  {
    channel: "beta",
    packaged: true,
    appName: "RDAI Beta",
    appID: "cn.com.rsmxm.rongdaai.beta",
    appUserModelID: "cn.com.rsmxm.rongdaai.beta",
    scheme: "rongdaai-beta",
  },
  {
    channel: "prod",
    packaged: true,
    appName: "RDAI",
    appID: "cn.com.rsmxm.rongdaai",
    appUserModelID: "cn.com.rsmxm.rongdaai",
    scheme: "rongdaai",
  },
  {
    channel: "local",
    packaged: false,
    appName: "RDAI Dev",
    appID: "cn.com.rsmxm.rongdaai.dev",
    appUserModelID: "cn.com.rsmxm.rongdaai.local",
    scheme: "rongdaai-local",
  },
  {
    channel: "dev",
    packaged: false,
    appName: "RDAI Dev",
    appID: "cn.com.rsmxm.rongdaai.dev",
    appUserModelID: "cn.com.rsmxm.rongdaai.local",
    scheme: "rongdaai-dev",
  },
] as const)(
  "identity for $channel (packaged=$packaged) isolates unpackaged AUMID from installed channels",
  ({ channel, packaged, appName, appID, appUserModelID, scheme }) => {
    expect(resolveIdentity(channel, packaged)).toEqual({ appName, appID, appUserModelID, scheme })
  },
)

const installedExe = "C:\\Users\\user\\AppData\\Local\\Programs\\cn.com.rsmxm.rongdaai.dev\\RDAI Dev.exe"

const devElectron = "D:\\repo\\node_modules\\electron\\dist\\electron.exe"

test.each([
  {
    name: "unpackaged Electron.lnk claiming the installed dev AUMID",
    shortcut: { appUserModelId: "cn.com.rsmxm.rongdaai.dev", target: devElectron },
    expected: true,
  },
  {
    name: "case-insensitive AUMID match",
    shortcut: { appUserModelId: "CN.COM.RSMXM.RONGDAAI.DEV", target: devElectron },
    expected: true,
  },
  {
    name: "unpackaged Electron.lnk with the isolated local AUMID",
    shortcut: { appUserModelId: "cn.com.rsmxm.rongdaai.local", target: devElectron },
    expected: false,
  },
  {
    name: "unrelated app shortcut",
    shortcut: { appUserModelId: "com.example.other", target: devElectron },
    expected: false,
  },
  {
    name: "shortcut without an AUMID",
    shortcut: { target: devElectron },
    expected: false,
  },
  {
    name: "shortcut targeting the installed executable itself",
    shortcut: { appUserModelId: "cn.com.rsmxm.rongdaai.dev", target: installedExe.toLowerCase() },
    expected: false,
  },
])("isCollidingDevShortcut returns $expected for $name", ({ shortcut, expected }) => {
  expect(isCollidingDevShortcut(shortcut, "cn.com.rsmxm.rongdaai.dev", installedExe)).toBe(expected)
})
