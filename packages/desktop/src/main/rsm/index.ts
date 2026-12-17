export * as Rsm from "./index"

import { app, safeStorage, shell } from "electron"
import path from "node:path"
import { DesktopCli } from "../service/desktop-cli"
import { SidecarCredentials } from "../service/sidecar-credentials"
import { createDesktopRuntime } from "./runtime"
import { createChatSync } from "./sync"
import { createSyncSources } from "./sync-sources"
import { Context, Effect, Layer } from "effect"
import { RsmCatalogChanged, RsmSapChanged, RsmStatusChanged } from "../../shared/ipc-rpc/events"
import { emitIpcEvent } from "../ipc-events"
import { getLastFocusedWindow, getRendererWindows, getWindowID } from "../windows"
import { focusWindow } from "../windows/focus"
import { APP_NAME, APP_SCHEME, CHANNEL } from "../constants"
import { authorizationReturnUrl } from "../identity"
import { DesktopStorage } from "../storage"
import { createAgentInstallations } from "./installations"
import { createRsmBroker } from "./broker"
import { createSapMcp, type SapMcp } from "./sap"

export type Interface = ReturnType<typeof createRsmBroker> & { readonly sap: SapMcp }

export class Service extends Context.Service<Service, Interface>()("opencode/desktop/Rsm") {}

/**
 * The one account broker of the process. Its window broadcast lives here so every window sees the same account and
 * tenant, while `broker.ts` stays free of Electron so its driver can be tested without it.
 */
export const layer = Layer.effect(
  Service,
  Effect.gen(function* () {
    const storage = yield* DesktopStorage.Service

    const cli = yield* DesktopCli.Service
    const installations = createAgentInstallations(storage.db)

    const sap = createSapMcp({
      get: (name, key) => storage.state.get(name, key),
      set: (name, key, value) => storage.state.set(name, key, value),
      flush: () => storage.flush(),
      home: app.getPath("home"),
      onChange: broadcastSap,
      secret: {
        available: () => safeStorage.isEncryptionAvailable(),
        encrypt: (value) => safeStorage.encryptString(value).toString("base64"),
        decrypt: (value) => safeStorage.decryptString(Buffer.from(value, "base64")),
      },
    })

    const resourceRoot = path.join(app.getPath("userData"), "enterprise")

    const runtime = createDesktopRuntime({
      root: resourceRoot,
      home: app.getPath("home"),
      command: async () => (await Effect.runPromise(cli.resolve)).command,
      credential: SidecarCredentials.enterprise,
      changed: () => broadcast(broker.status()),
      mcp: (manifest) => sap.servers(manifest),
      sync: { sources: createSyncSources(storage.db), installations },
    })

    function broadcastSap() {
      const status = sap.status()

      for (const win of getRendererWindows()) emitIpcEvent(win.webContents, new RsmSapChanged({ status }))
    }

    function broadcast(status: ReturnType<Interface["status"]>) {
      for (const win of getRendererWindows()) emitIpcEvent(win.webContents, new RsmStatusChanged({ status }))
    }

    const broker = createRsmBroker({
      endpoints: runtime.endpoints,
      runtime: runtime.activate,
      installations,
      openExternal: (url) => shell.openExternal(url),
      focus: () => focusWindow(getLastFocusedWindow(), app),
      returnUrl: () => {
        const window = getLastFocusedWindow()

        // A verification process can open the installed app without claiming its protocol.
        const handler =
          app.isPackaged && app.isDefaultProtocolClient(APP_SCHEME)
            ? APP_NAME
            : app.getApplicationNameForProtocol(`${APP_SCHEME}://console/authorized`)

        return authorizationReturnUrl(CHANNEL, (window && getWindowID(window)) ?? "rsm", handler)
      },
      onChange: broadcast,
      onCatalogChange: (section) => {
        for (const win of getRendererWindows()) emitIpcEvent(win.webContents, new RsmCatalogChanged({ section }))
      },
      modelSync: true,
      modelConfig: runtime.setModelConfig,
      account: runtime.account,
      resourceRoot,
      invalidate: runtime.invalidate,
      chatSync: createChatSync({
        command: async () => (await Effect.runPromise(cli.resolve)).command,
        sources: runtime.syncSources,
        changed: () => broadcast(broker.status()),
        expired: () => broker.expireSession(),
      }),
    })

    // The SAP gateways start with the desktop; their state is observable from Settings > Account.
    void sap.start()

    yield* Effect.addFinalizer(() =>
      Effect.sync(() => {
        broker.dispose()
        runtime.dispose()
        sap.dispose()
      }),
    )

    return Service.of({ ...broker, sap })
  }),
)
