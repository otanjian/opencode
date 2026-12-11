export * as Rsm from "./index"

import { app, safeStorage, shell } from "electron"
import path from "node:path"
import { DesktopCli } from "../service/desktop-cli"
import { SidecarCredentials } from "../service/sidecar-credentials"
import { createDesktopRuntime } from "./runtime"
import { modelSyncEnabled } from "./mode"
import { Context, Effect, Layer } from "effect"
import { RsmSapChanged, RsmStatusChanged } from "../../shared/ipc-rpc/events"
import { emitIpcEvent } from "../ipc-events"
import { getRendererWindows } from "../windows"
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

    const runtime = createDesktopRuntime({
      root: path.join(app.getPath("userData"), "enterprise"),
      home: app.getPath("home"),
      command: async () => (await Effect.runPromise(cli.resolve)).command,
      credential: SidecarCredentials.enterprise,
      changed: () => broadcast(broker.status()),
      mcp: (manifest) => sap.servers(manifest),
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
      installations: createAgentInstallations(storage.db),
      openExternal: (url) => shell.openExternal(url),
      onChange: broadcast,
      modelSync: modelSyncEnabled(process.env, undefined, import.meta.env.OPENCODE_RSM_DESKTOP === true),
      modelConfig: runtime.setModelConfig,
      account: runtime.account,
      catalogMcp: (manifest) => Object.keys(sap.servers(manifest) ?? {}),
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
