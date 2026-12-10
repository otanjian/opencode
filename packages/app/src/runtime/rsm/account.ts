import { createSignal, onCleanup, onMount } from "solid-js"
import { usePlatform } from "@/runtime/platform/platform"
import type { RsmFailure, RsmModelFailure, RsmStatus } from "@/runtime/platform/rsm"

/**
 * The account view's state: the last snapshot the main process published, and the calls that change it.
 *
 * The snapshot is the only thing the renderer ever sees of the account; it carries no native session Bearer.
 */
export function createRsmAccount() {
  const platform = usePlatform()
  const rsm = platform.rsm
  const [status, setStatus] = createSignal<RsmStatus>()

  onMount(() => {
    if (!rsm) return

    let live = true
    let receivedSnapshot = false

    const stop = rsm.onChanged((next) => {
      receivedSnapshot = true

      if (live) setStatus(next)
    })

    void rsm
      .status()
      .then((next) => {
        if (live && !receivedSnapshot) setStatus(next)
      })
      .catch(() => undefined)

    onCleanup(() => {
      live = false
      stop()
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
    void action()
      .then(setStatus)
      .catch(refresh)
  }

  return {
    status,
    available: () => rsm !== undefined,
    visible: () => rsm !== undefined && status()?.enabled === true,
    signIn: () => rsm && perform(() => rsm.login()),
    cancel: () => rsm && perform(() => rsm.cancelLogin()),
    selectTenant: (tenantId: string) => rsm && perform(() => rsm.selectTenant(tenantId)),
    revalidate: () => rsm && perform(() => rsm.revalidate()),
    refreshModel: () => rsm && perform(() => rsm.refreshModel()),
    signOut: () => rsm && perform(() => rsm.logout()),
  }
}

export type RsmAccountStore = ReturnType<typeof createRsmAccount>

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
