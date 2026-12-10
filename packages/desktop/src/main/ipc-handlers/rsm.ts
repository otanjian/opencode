import { Effect } from "effect"
import { RsmRpcs } from "../../shared/ipc-rpc"
import type { RsmError } from "../../shared/ipc-rpc/rsm"
import { RsmBrokerError } from "../rsm/broker"
import { Rsm } from "../rsm"

export const rsmHandlers = RsmRpcs.toLayer(
  Effect.gen(function* () {
    const rsm = yield* Rsm.Service

    // The broker only refuses a request the current phase does not allow; anything else is a defect.
    const run = <Value>(action: () => Value) =>
      Effect.try({
        try: action,
        catch: (error) => {
          if (error instanceof RsmBrokerError) return { code: error.code, message: error.message } satisfies RsmError

          throw error
        },
      })

    return RsmRpcs.of({
      RsmGetStatus: () => Effect.sync(() => rsm.status()),
      RsmAgentAction: (request) => Effect.promise(() => rsm.agentAction(request)),
      RsmListWorkbench: () => Effect.promise(() => rsm.listWorkbench()),
      RsmGetAgentAvatar: ({ id }) => Effect.promise(() => rsm.agentAvatar(id)),
      RsmSetServer: ({ origin }) => run(() => rsm.setServer(origin)),
      RsmLogin: () => run(() => rsm.login()),
      RsmCancelLogin: () => run(() => rsm.cancelLogin()),
      RsmSelectTenant: ({ tenantId }) => run(() => rsm.selectTenant(tenantId)),
      RsmRevalidate: () => run(() => rsm.revalidate()),
      RsmRefreshModel: () => run(() => rsm.refreshModel()),
      RsmLogout: () => run(() => rsm.logout()),
    })
  }),
)
