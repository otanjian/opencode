export * as Rsm from "./index"

import { app, shell } from "electron"
import path from "node:path"
import { DesktopCli } from "../service/desktop-cli"
import { SidecarCredentials } from "../service/sidecar-credentials"
import { createDesktopRuntime } from "./runtime"
import { chatSyncEnabled, modelSyncEnabled } from "./mode"
import { createChatSync } from "./sync"
import { createSyncSources } from "./sync-sources"
import { Context, Effect, Layer } from "effect"
import { RsmStatusChanged } from "../../shared/ipc-rpc/events"
import { emitIpcEvent } from "../ipc-events"
import { getLastFocusedWindow, getRendererWindows, getWindowID } from "../windows"
import { APP_SCHEME } from "../constants"
import { DesktopStorage } from "../storage"
import { createAgentInstallations } from "./installations"
import { createRsmBroker } from "./broker"

export type Interface = ReturnType<typeof createRsmBroker>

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

    const runtime = createDesktopRuntime({
      root: path.join(app.getPath("userData"), "enterprise"),
      home: app.getPath("home"),
      command: async () => (await Effect.runPromise(cli.resolve)).command,
      credential: SidecarCredentials.enterprise,
      changed: () => broadcast(broker.status()),
      sync: { enabled: chatSyncEnabled(process.env), sources: createSyncSources(storage.db), installations },
    })

    function broadcast(status: ReturnType<Interface["status"]>) {
      for (const win of getRendererWindows()) emitIpcEvent(win.webContents, new RsmStatusChanged({ status }))
    }

    const broker: Interface = createRsmBroker({
      endpoints: runtime.endpoints,
      runtime: runtime.activate,
      installations,
      openExternal: (url) => shell.openExternal(url),
      returnUrl: () => {
        const window = getLastFocusedWindow()

        // This existing return route only focuses a window; authentication stays on the loopback connection.
        return `${APP_SCHEME}://console/authorized?window=${encodeURIComponent((window && getWindowID(window)) ?? "rsm")}`
      },
      onChange: broadcast,
      modelSync: modelSyncEnabled(process.env),
      modelConfig: runtime.setModelConfig,
      account: runtime.account,
      chatSync: chatSyncEnabled(process.env)
        ? createChatSync({
            command: async () => (await Effect.runPromise(cli.resolve)).command,
            sources: runtime.syncSources,
            changed: () => broadcast(broker.status()),
            expired: () => broker.expireSession(),
          })
        : undefined,
    })

    yield* Effect.addFinalizer(() =>
      Effect.sync(() => {
        broker.dispose()
        runtime.dispose()
      }),
    )

    return Service.of(broker)
  }),
)
