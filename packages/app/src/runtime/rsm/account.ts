import { Option, Schema } from "effect"
import { createSignal, onCleanup, onMount } from "solid-js"
import { usePlatform } from "@/runtime/platform/platform"
import type {
  RsmFailure,
  RsmModelFailure,
  RsmSapAction,
  RsmSapInput,
  RsmSapStatus,
  RsmSapUpdate,
  RsmStatus,
} from "@/runtime/platform/rsm"

/**
 * The account view's state: the last snapshot the main process published, and the calls that change it.
 *
 * The snapshot is the only thing the renderer ever sees of the account; it carries no native session Bearer.
 */
export function createRsmAccount() {
  const platform = usePlatform()
  const rsm = platform.rsm
  const [status, setStatus] = createSignal<RsmStatus>()
  const [sap, setSap] = createSignal<RsmSapStatus>()
  const [sapError, setSapError] = createSignal<RsmSapErrorKey>()
  const [sapBusy, setSapBusy] = createSignal(false)

  onMount(() => {
    if (!rsm) return

    let live = true
    let receivedSnapshot = false
    let receivedSap = false

    const stop = rsm.onChanged((next) => {
      receivedSnapshot = true

      if (live) setStatus(next)
    })

    const stopSap = rsm.onSapChanged((next) => {
      receivedSap = true

      if (live && next.scope !== sap()?.scope) setSapError(undefined)

      if (live) setSap(next)
    })

    void rsm
      .status()
      .then((next) => {
        if (live && !receivedSnapshot) setStatus(next)
      })
      .catch(() => undefined)

    void rsm
      .sapStatus()
      .then((next) => {
        if (live && !receivedSap) setSap(next)
      })
      .catch(() => undefined)

    onCleanup(() => {
      live = false
      stop()
      stopSap()
    })
  })

  const refresh = () => {
    if (!rsm) return
    void rsm
      .status()
      .then(setStatus)
      .catch(() => undefined)
  }

  // A rejected call (the state moved under the window) leaves the published snapshot as the truth.
  const perform = (action: () => Promise<RsmStatus>) => {
    void action().then(setStatus).catch(refresh)
  }

  const refreshSap = () => {
    if (!rsm) return
    void rsm
      .sapStatus()
      .then(setSap)
      .catch(() => undefined)
  }

  const performSap = (action: () => Promise<RsmSapStatus>): Promise<boolean> => {
    const scope = sap()?.scope
    setSapBusy(true)
    setSapError(undefined)

    return action()
      .then(
        (next) => {
          if (next.scope !== scope || sap()?.scope !== scope) return false
          setSap(next)

          return true
        },
        (error) => {
          if (sap()?.scope === scope) setSapError(sapErrorKey(error))

          return false
        },
      )
      .finally(() => setSapBusy(false))
  }

  return {
    status,
    available: () => rsm !== undefined,
    visible: () => rsm !== undefined && (status()?.enabled === true || status()?.chatSync !== undefined),
    signIn: () => rsm && perform(() => rsm.login()),
    cancel: () => rsm && perform(() => rsm.cancelLogin()),
    selectTenant: (tenantId: string) => rsm && perform(() => rsm.selectTenant(tenantId)),
    revalidate: () => rsm && perform(() => rsm.revalidate()),
    refreshModel: () => rsm && perform(() => rsm.refreshModel()),
    signOut: () => rsm && perform(() => rsm.logout()),
    sap,
    sapError,
    sapBusy,
    refreshSap,
    testSap: (scope: string, input: RsmSapInput) => rsm?.testSapConnection(scope, input),
    saveSap: (update: RsmSapUpdate, scope = sap()?.scope ?? "") =>
      rsm && performSap(() => rsm.setSapConfig(scope, update)),
    controlSap: (action: RsmSapAction, gateway?: "abap" | "pyrfc") =>
      rsm && performSap(() => rsm.controlSap(sap()?.scope ?? "", action, gateway)),
  }
}

export type RsmAccountStore = ReturnType<typeof createRsmAccount>

/** The copy for a rejected SAP settings call, as an i18n key. */
export type RsmSapErrorKey =
  | "settings.account.sap.invalid"
  | "settings.account.sap.unavailable"
  | "settings.account.sap.secureStorageUnavailable"
  | "settings.account.sap.failed"

const decodeSapFailure = Schema.decodeUnknownOption(Schema.Struct({ code: Schema.optional(Schema.String) }))

// SAFETY: an IPC rejection's reason is unknown by contract; this is the boundary that reads its schema-checked code.
// oxlint-disable-next-line anti-slop/no-unknown-parameters -- see SAFETY above
export function sapErrorKey(error: unknown): RsmSapErrorKey {
  const code = Option.getOrUndefined(decodeSapFailure(error))?.code

  if (code === "sap-invalid") return "settings.account.sap.invalid"

  if (code === "sap-unavailable") return "settings.account.sap.unavailable"

  if (code === "sap-secure-storage-unavailable") return "settings.account.sap.secureStorageUnavailable"

  return "settings.account.sap.failed"
}

/** The copy for a verification failure, shared by the account settings and the sign-in gate. */
export function rsmFailureKey(failure: RsmFailure) {
  return rsmFailureKeys[failure.code]
}

/** The copy for a managed model failure, shared by the account settings and the model picker. */
export function rsmModelFailureKey(failure: RsmModelFailure) {
  return rsmModelFailureKeys[failure.code]
}

const rsmModelFailureKeys = {
  "model-forbidden": "settings.account.model.failure.model-forbidden",
  "model-unavailable": "settings.account.model.failure.model-unavailable",
  "model-protocol-unsupported": "settings.account.model.failure.model-protocol-unsupported",
  "model-invalid": "settings.account.model.failure.model-invalid",
  "model-network": "settings.account.model.failure.model-network",
} as const

const rsmFailureKeys = {
  "authorization-cancelled": "settings.account.failure.authorization-cancelled",
  "authorization-timeout": "settings.account.failure.authorization-timeout",
  "authorization-failed": "settings.account.failure.authorization-failed",
  "client-unregistered": "settings.account.failure.client-unregistered",
  unverified: "settings.account.failure.unverified",
  "session-expired": "settings.account.failure.session-expired",
  "membership-revoked": "settings.account.failure.membership-revoked",
  "password-change-required": "settings.account.failure.password-change-required",
  "account-disabled": "settings.account.failure.account-disabled",
} as const
