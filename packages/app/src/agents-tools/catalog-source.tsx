import { Button } from "@opencode/ui/button"
import { Loader } from "@opencode/ui/loader"
import { createMemo, createResource, Show } from "solid-js"
import { useLanguage } from "@/runtime/i18n/language"
import { usePlatform } from "@/runtime/platform/platform"
import { createRsmAccount, rsmFailureKey } from "@/runtime/rsm/account"
import type { RsmAgentCatalog } from "@/runtime/platform/rsm"

/**
 * The skills and tools the enterprise server declares for the agents this account installed.
 *
 * The main process reads them from the server on every call, so a skill or tool deployed there shows without a
 * reinstall. This resource only decides when to ask: it re-reads when the signed-in identity, team or installed set
 * changes, so one account's answer never outlives it.
 */
export function useAgentCatalog() {
  const platform = usePlatform()
  const account = createRsmAccount()

  const identity = createMemo(() => {
    const status = account.status()

    if (!status?.account || status.phase !== "signed-in" || !status.tenantId) return

    // A team's catalog is only readable once its role permissions are verified; asking earlier answers `forbidden`.
    if (status.permission?.status !== "verified") return

    return [
      status.origin,
      status.account.userId,
      status.tenantId,
      (status.installed ?? []).map((item) => item.id).join(","),
    ].join("\n")
  })

  const [catalog, { refetch: refreshCatalog }] = createResource(identity, async (): Promise<RsmAgentCatalog> => {
    const rsm = platform.rsm

    if (!rsm) return { status: "unavailable" }

    return rsm.agentCatalog().catch((): RsmAgentCatalog => ({ status: "failed" }))
  })

  const agents = createMemo(() => {
    const value = catalog()

    return value?.status === "ready" ? value.agents : []
  })

  const failure = createMemo(() => {
    const value = catalog()

    return value && value.status !== "ready" ? value.status : undefined
  })

  const errorKey = createMemo(() => {
    const permission = account.status()?.permission

    if (permission?.status === "failed") return rsmFailureKey(permission.failure)

    if (permission?.status === "unavailable")
      return permission.reason === "password-change"
        ? "settings.account.permissionsPassword"
        : "settings.account.permissionsUnavailable"

    if (!permission) return "settings.account.permissionsUnavailable"

    return catalogFailureKeys[failure() ?? "failed"]
  })

  const state = createMemo<"loading" | "signin" | "failed" | "ready">(() => {
    const status = account.status()

    if (!platform.rsm) return "signin"

    if (status === undefined) return "loading"

    if (!status.account || status.phase !== "signed-in" || !status.tenantId) return "signin"

    if (status.permission?.status === "loading") return "loading"

    if (status.permission?.status !== "verified") return "failed"

    if (catalog.loading || catalog() === undefined) return "loading"

    return catalog()?.status === "ready" ? "ready" : "failed"
  })

  const refetch = () => {
    if (account.status()?.permission?.status !== "verified") return account.revalidate()

    return refreshCatalog()
  }

  return { catalog, agents, failure, errorKey, state, refetch, account }
}

/** The copy for a catalog that the main process could not answer. */
export const catalogFailureKeys = {
  expired: "settings.account.failure.session-expired",
  forbidden: "agentsTools.catalog.forbidden",
  unavailable: "agentsTools.catalog.serverRequired",
  failed: "agentsTools.catalog.offline",
} as const

/** The one place a loading, signed-out or unreachable catalog is drawn for both tabs. */
export function CatalogFallback(props: { source: ReturnType<typeof useAgentCatalog> }) {
  const language = useLanguage()

  return (
    <Show
      when={props.source.state() !== "loading"}
      fallback={<Loader aria-label={language.t("agentsTools.catalog.loading")} />}
    >
      <Show
        when={props.source.state() === "failed"}
        fallback={<p class="agent-catalog-empty">{language.t("agentsTools.catalog.serverRequired")}</p>}
      >
        <div class="agent-catalog-empty">
          <p role="status">{language.t(props.source.errorKey())}</p>
          <Button size="small" onClick={() => void props.source.refetch()}>
            {language.t("common.retry")}
          </Button>
        </div>
      </Show>
    </Show>
  )
}
