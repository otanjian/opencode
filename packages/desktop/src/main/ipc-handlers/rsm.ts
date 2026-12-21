import { Effect } from "effect"
import { RsmRpcs } from "../../shared/ipc-rpc"
import type { RsmError } from "../../shared/ipc-rpc/rsm"
import { RsmBrokerError } from "../rsm/broker"
import { SapError } from "../rsm/sap"
import { Rsm } from "../rsm"

export const rsmHandlers = RsmRpcs.toLayer(
  Effect.gen(function* () {
    const rsm = yield* Rsm.Service

    // SAFETY: an RPC rejection's reason is unknown by contract; this is the boundary that maps the two domain errors.
    // oxlint-disable-next-line anti-slop/no-unknown-parameters -- see SAFETY above
    const failure = (error: unknown) => {
      if (error instanceof RsmBrokerError || error instanceof SapError)
        return { code: error.code, message: error.message } satisfies RsmError

      throw error
    }

    const run = <Value>(action: () => Value) =>
      Effect.try({
        try: action,
        catch: failure,
      })

    const runPromise = <Value>(action: () => Promise<Value>) =>
      Effect.tryPromise({
        try: action,
        catch: failure,
      })

    return RsmRpcs.of({
      RsmGetStatus: () => Effect.sync(() => rsm.status()),
      RsmAgentAction: (request) => Effect.promise(() => rsm.agentAction(request)),
      RsmListWorkbench: () => Effect.promise(() => rsm.listWorkbench()),
      RsmGetAgentCatalog: ({ refresh }) => Effect.sync(() => rsm.catalogSnapshot(refresh)),
      RsmGetAgentAvatar: ({ id }) => Effect.promise(() => rsm.agentAvatar(id)),
      RsmSetServer: ({ origin }) => run(() => rsm.setServer(origin)),
      RsmLogin: () => run(() => rsm.login()),
      RsmCancelLogin: () => run(() => rsm.cancelLogin()),
      RsmSelectTenant: ({ tenantId }) => run(() => rsm.selectTenant(tenantId)),
      RsmRevalidate: () => run(() => rsm.revalidate()),
      RsmRefreshModel: () => run(() => rsm.refreshModel()),
      RsmLogout: () => run(() => rsm.logout()),
      RsmGetSapStatus: () => Effect.sync(() => rsm.sap.status()),
      RsmTestSapConnection: ({ scope, input }) => runPromise(() => rsm.sap.test(input, scope)),
      RsmSetSapConfig: ({ scope, update }) => runPromise(() => rsm.sap.write(update, scope)),
      RsmControlSap: ({ scope, action, gateway }) => runPromise(() => rsm.sap.control(action, scope, gateway)),
    })
  }),
)
