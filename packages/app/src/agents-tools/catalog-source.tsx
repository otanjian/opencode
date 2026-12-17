import { Button } from "@opencode/ui/button"
import { Icon } from "@opencode/ui/icon"
import { Loader } from "@opencode/ui/loader"
import { TextInput } from "@opencode/ui/text-input"
import { createMemo, createResource, createSignal, For, Match, onCleanup, Show, Switch } from "solid-js"
import { useLanguage } from "@/runtime/i18n/language"
import { usePlatform } from "@/runtime/platform/platform"
import { createRsmAccount, rsmFailureKey } from "@/runtime/rsm/account"
import type { RsmAgentCatalog, RsmAgentRequest, RsmCatalogSkill, RsmCatalogTool } from "@/runtime/platform/rsm"
import "./catalog.css"

const failureKeys = {
  expired: "settings.account.failure.session-expired",
  forbidden: "agentsTools.library.forbidden",
  unavailable: "agentsTools.library.unavailable",
  failed: "agentsTools.catalog.offline",
} as const

const states = {
  syncing: "common.loading",
  synced: "agentsTools.library.synced",
  "catalog-only": "agentsTools.library.catalogOnly",
  disabled: "agentsTools.library.disabled",
  failed: "agentsTools.library.failed",
} as const

type Section = "skills" | "tools"

type Scope = Pick<RsmAgentRequest, "origin" | "tenantId" | "userId">

export type CatalogSource = ReturnType<typeof createCatalogSource>

// Keep the verified snapshot alive while tab panels mount and unmount.
export function createCatalogSource() {
  const platform = usePlatform()
  const account = createRsmAccount()

  const scope = createMemo(
    () => {
      const status = account.status()

      if (
        !status?.account ||
        status.phase !== "signed-in" ||
        !status.tenantId ||
        status.permission?.status !== "verified" ||
        !platform.rsm
      )
        return

      return { origin: status.origin, userId: status.account.userId, tenantId: status.tenantId }
    },
    undefined,
    { equals: (a, b) => a?.origin === b?.origin && a?.userId === b?.userId && a?.tenantId === b?.tenantId },
  )

  const [catalog, { refetch }] = createResource<{ key: Scope; result?: RsmAgentCatalog }, Scope, Section>(
    scope,
    async (key, info) => {
      const refresh = info.refetching === "skills" || info.refetching === "tools" ? info.refetching : undefined
      const result = await platform.rsm?.agentCatalog(refresh).catch((): RsmAgentCatalog => ({ status: "failed" }))

      return { key, result }
    },
  )

  if (platform.rsm)
    onCleanup(
      platform.rsm.onCatalogChanged(() => {
        if (scope()) void refetch()
      }),
    )

  const current = createMemo(() => {
    if (catalog.state !== "ready" && catalog.state !== "refreshing") return
    const value = catalog.latest

    if (value?.key !== scope()) return

    return value?.result
  })

  return { account, scope, current, loading: () => catalog.loading, refresh: (section: Section) => refetch(section) }
}

export function ResourceCatalog(props: { section: Section; source: CatalogSource }) {
  const platform = usePlatform()
  const language = useLanguage()
  const account = props.source.account
  const [query, setQuery] = createSignal("")

  const page = createMemo(() => {
    const result = props.source.current()

    return result?.status === "ready" ? result[props.section] : undefined
  })

  const failure = createMemo(() => {
    const permission = account.status()?.permission

    if (permission?.status === "failed") return rsmFailureKey(permission.failure)

    if (permission?.status === "unavailable")
      return permission.reason === "password-change"
        ? "settings.account.permissionsPassword"
        : "settings.account.permissionsUnavailable"
    const result = props.source.current()
    const status = result?.status === "ready" ? page()?.status : result?.status

    if (!status || status === "ready" || status === "loading" || status === "refreshing") return failureKeys.failed

    return failureKeys[status]
  })

  const filtered = createMemo(() => {
    const search = query().trim().toLowerCase()
    const items: readonly (RsmCatalogSkill | RsmCatalogTool)[] = page()?.items ?? []

    return items.filter((item) =>
      [item.id, item.name, item.description].some((text) => text.toLowerCase().includes(search)),
    )
  })

  const refreshing = createMemo(
    () =>
      props.source.loading() ||
      page()?.status === "refreshing" ||
      page()?.items.some((item) => "state" in item && item.state === "syncing"),
  )

  const retry = () => (props.source.scope() ? props.source.refresh(props.section) : account.revalidate())

  return (
    <div class="agent-catalog">
      <Switch
        fallback={
          <div class="agent-catalog-empty">
            <p role="status">{language.t(failure())}</p>
            <Button size="small" onClick={() => void retry()}>
              {language.t("common.retry")}
            </Button>
          </div>
        }
      >
        <Match
          when={
            !platform.rsm ||
            (account.status() &&
              (!account.status()?.account || !account.status()?.tenantId || account.status()?.phase !== "signed-in"))
          }
        >
          <p class="agent-catalog-empty">{language.t("agentsTools.catalog.serverRequired")}</p>
        </Match>
        <Match
          when={
            !account.status() ||
            account.status()?.permission?.status === "loading" ||
            (!props.source.current() && props.source.loading()) ||
            page()?.status === "loading"
          }
        >
          <Loader aria-label={language.t("agentsTools.library.loading")} />
        </Match>
        <Match when={page()?.status === "ready" || page()?.status === "refreshing"}>
          <div class="agent-catalog-toolbar">
            <TextInput
              type="search"
              appearance="large"
              surface="layer-1"
              class="agent-catalog-search"
              value={query()}
              onInput={(event) => setQuery(event.currentTarget.value)}
              aria-label={language.t("agentsTools.library.search")}
              placeholder={language.t("agentsTools.library.search")}
            />
            <Button size="small" disabled={refreshing()} onClick={() => void retry()}>
              <Show when={refreshing()}>
                <Loader />
              </Show>
              {language.t("agentsTools.library.refresh")}
            </Button>
          </div>
          <section class="agent-catalog-group">
            <h2 class="agent-catalog-heading">
              {language.t(props.section === "skills" ? "agentsTools.shared.skills" : "agentsTools.shared.tools")} ·{" "}
              {filtered().length}
            </h2>
            <Show
              when={filtered().length}
              fallback={
                <p class="agent-catalog-empty">
                  {language.t(
                    page()?.items.length
                      ? "agentsTools.library.noMatches"
                      : props.section === "skills"
                        ? "agentsTools.library.noSkills"
                        : "agentsTools.library.noTools",
                  )}
                </p>
              }
            >
              <ul class="agent-catalog-skills">
                <For each={filtered()}>
                  {(item) => (
                    <li class="agent-catalog-skill">
                      <Icon
                        name={props.section === "skills" ? "post-skill" : "terminal"}
                        class="text-v2-icon-icon-muted shrink-0"
                      />
                      <div class="agent-catalog-skill-copy">
                        <span class="agent-catalog-skill-name">{item.name}</span>
                        <Show when={item.description}>
                          <span class="agent-catalog-skill-description">{item.description}</span>
                        </Show>
                        <span class="agent-catalog-skill-meta">{item.id}</span>
                      </div>
                      {"source" in item ? (
                        <div class="agent-catalog-resource-status">
                          <span
                            class={item.state === "failed" ? "agent-catalog-skill-warning" : "agent-catalog-skill-meta"}
                          >
                            {language.t(states[item.state])}
                          </span>
                          <span class="agent-catalog-skill-meta">
                            {language.t(
                              item.source === "public_builtin"
                                ? "agentsTools.library.builtin"
                                : "agentsTools.library.team",
                            )}
                          </span>
                        </div>
                      ) : (
                        <Show when={item.explicit}>
                          <span class="agent-catalog-resource-status agent-catalog-skill-meta">
                            {language.t("agentsTools.library.explicit")}
                          </span>
                        </Show>
                      )}
                    </li>
                  )}
                </For>
              </ul>
            </Show>
          </section>
        </Match>
      </Switch>
    </div>
  )
}
