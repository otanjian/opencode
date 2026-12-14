import { Button } from "@opencode/ui/button"
import { Icon } from "@opencode/ui/icon"
import { Loader } from "@opencode/ui/loader"
import { TextInput } from "@opencode/ui/text-input"
import { createMemo, createResource, createSignal, For, Match, Show, Switch } from "solid-js"
import { useLanguage } from "@/runtime/i18n/language"
import { usePlatform } from "@/runtime/platform/platform"
import { createRsmAccount, rsmFailureKey } from "@/runtime/rsm/account"
import type { RsmAgentCatalog, RsmCatalogSkill, RsmCatalogTool } from "@/runtime/platform/rsm"
import "./catalog.css"

const failureKeys = {
  expired: "settings.account.failure.session-expired",
  forbidden: "agentsTools.library.forbidden",
  unavailable: "agentsTools.library.unavailable",
  failed: "agentsTools.catalog.offline",
} as const

const states = {
  synced: "agentsTools.library.synced",
  "catalog-only": "agentsTools.library.catalogOnly",
  disabled: "agentsTools.library.disabled",
  failed: "agentsTools.library.failed",
} as const

export function ResourceCatalog(props: { section: "skills" | "tools" }) {
  const platform = usePlatform()
  const language = useLanguage()
  const account = createRsmAccount()
  const [query, setQuery] = createSignal("")

  const identity = createMemo(() => {
    const status = account.status()

    if (
      !status?.account ||
      status.phase !== "signed-in" ||
      !status.tenantId ||
      status.permission?.status !== "verified"
    )
      return

    return JSON.stringify([status.origin, status.account.userId, status.tenantId])
  })

  const [catalog, { refetch }] = createResource(identity, async (key) => {
    const result = await platform.rsm?.agentCatalog().catch((): RsmAgentCatalog => ({ status: "failed" }))

    return { key, result }
  })

  const current = createMemo(() => {
    if (catalog.state !== "ready" && catalog.state !== "refreshing") return
    const value = catalog.latest

    if (value?.key !== identity()) return

    return value?.result
  })

  const page = createMemo(() => {
    const result = current()

    return result?.status === "ready" ? result[props.section] : undefined
  })

  const failure = createMemo(() => {
    const permission = account.status()?.permission

    if (permission?.status === "failed") return rsmFailureKey(permission.failure)

    if (permission?.status === "unavailable")
      return permission.reason === "password-change"
        ? "settings.account.permissionsPassword"
        : "settings.account.permissionsUnavailable"
    const result = current()
    const status = result?.status === "ready" ? page()?.status : result?.status

    return failureKeys[status && status !== "ready" ? status : "failed"]
  })

  const filtered = createMemo(() => {
    const search = query().trim().toLowerCase()
    const items: readonly (RsmCatalogSkill | RsmCatalogTool)[] = page()?.items ?? []

    return items.filter((item) =>
      [item.id, item.name, item.description].some((text) => text.toLowerCase().includes(search)),
    )
  })

  const retry = () => (identity() ? refetch() : account.revalidate())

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
            !account.status() || account.status()?.permission?.status === "loading" || (!current() && catalog.loading)
          }
        >
          <Loader aria-label={language.t("agentsTools.library.loading")} />
        </Match>
        <Match when={page()?.status === "ready"}>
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
            <Button size="small" disabled={catalog.loading} onClick={() => void refetch()}>
              <Show when={catalog.loading}>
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
