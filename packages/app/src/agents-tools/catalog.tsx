import { SapAssistant } from "./sap-assistant"
import { Avatar } from "@opencode/ui/avatar"
import { Button } from "@opencode/ui/button"
import { Icon } from "@opencode/ui/icon"
import { Loader } from "@opencode/ui/loader"
import { Select } from "@opencode/ui/select"
import { TextInput } from "@opencode/ui/text-input"
import { createMemo, createResource, createSignal, For, Match, onCleanup, Show, Switch } from "solid-js"
import { createStore } from "solid-js/store"
import { useLanguage } from "@/runtime/i18n/language"
import { usePlatform } from "@/runtime/platform/platform"
import type {
  RsmAgentRequest,
  RsmAgentResult,
  RsmPlatform,
  RsmStatus,
  RsmWorkbench,
  RsmWorkbenchAgent,
} from "@/runtime/platform/rsm"
import type { CatalogSource } from "./catalog-source"
import "./catalog.css"

import { agentActionError, cardView, transition, type CardState } from "./machine"

type Scope = Pick<RsmAgentRequest, "origin" | "tenantId" | "userId">

export type OpenAgentDraft = (binding: Scope & { id: string; localId: string }, server: string) => Promise<boolean>

export function AgentCatalog(props: { openDraft: OpenAgentDraft; source: CatalogSource }) {
  const language = useLanguage()
  const platform = usePlatform()
  const account = props.source.account

  return (
    <div class="agent-catalog">
      <Show
        when={props.source.scope()}
        keyed
        fallback={
          <Show
            when={platform.rsm && (!account.status() || account.status()?.permission?.status === "loading")}
            fallback={<p>{language.t("agentsTools.catalog.account")}</p>}
          >
            <Loader aria-label={language.t("agentsTools.catalog.loading")} />
          </Show>
        }
      >
        {(identity) => (
          <Show when={platform.rsm}>
            {(rsm) => (
              <AccountCatalog
                account={account}
                rsm={rsm()}
                scope={identity}
                openDraft={props.openDraft}
                launchPermissions={account.status()?.launchPermissions}
              />
            )}
          </Show>
        )}
      </Show>
    </div>
  )
}

function AccountCatalog(props: {
  account: CatalogSource["account"]
  rsm: RsmPlatform
  scope: Scope
  openDraft: OpenAgentDraft
  launchPermissions: RsmStatus["launchPermissions"]
}) {
  const language = useLanguage()

  // A changed list of exact assistant IDs affects the notice shown before installation.
  const bindings = createMemo(() => JSON.stringify(props.account.sap()?.settings.agents ?? []))

  const [directory, { refetch }] = createResource(bindings, async (): Promise<RsmWorkbench> => {
    return Promise.try(() => props.rsm.listWorkbench()).catch(() => ({ status: "failed" }))
  })

  const result = () => (directory.state === "ready" ? directory.latest : undefined)

  const ready = () => {
    const value = result()

    return value?.status === "ready" ? value : undefined
  }

  const errorKey = () => {
    const value = result()

    if (!value || value.status === "ready") return

    return catalogErrors[value.status]
  }

  return (
    <Switch fallback={<Loader aria-label={language.t("agentsTools.catalog.loading")} />}>
      <Match when={ready()}>
        {(catalog) => <CatalogCards agents={catalog().agents} installed={catalog().installed} {...props} />}
      </Match>
      <Match when={errorKey()}>
        {(key) => (
          <div role="status" class="flex items-center gap-3">
            {language.t(key())}
            <Button size="small" onClick={() => void refetch()}>
              {language.t("common.retry")}
            </Button>
          </div>
        )}
      </Match>
    </Switch>
  )
}

const filters = ["all", "notInstalled", "installed"] as const

const catalogErrors = {
  expired: "settings.account.failure.session-expired",
  forbidden: "agentsTools.catalog.forbidden",
  failed: "agentsTools.catalog.failed",
} as const

type Filter = (typeof filters)[number]

function CatalogCards(props: {
  agents: readonly RsmWorkbenchAgent[]
  installed: readonly string[]
  account: CatalogSource["account"]
  rsm: RsmPlatform
  scope: Scope
  openDraft: OpenAgentDraft
  launchPermissions: RsmStatus["launchPermissions"]
}) {
  const language = useLanguage()

  const [view, setView] = createStore<{ query: string; filter: Filter; tag: string | undefined }>({
    query: "",
    filter: "all",
    tag: undefined,
  })

  const [cards, setCards] = createSignal(new Map<string, CardState>())
  const lifetime = new AbortController()
  onCleanup(() => lifetime.abort())

  const initial = new Set(props.installed)
  const permissions = createMemo(() => new Map(props.launchPermissions?.map((entry) => [entry.id, entry.status])))
  const state = (id: string): CardState => cards().get(id) ?? { status: "idle", installed: initial.has(id) }

  const update = (id: string, event: Parameters<typeof transition>[1]) => {
    const previous = state(id)
    const next = transition(previous, event)

    if (previous === next) return false
    setCards((map) => new Map(map).set(id, next))

    return true
  }

  async function activate(id: string) {
    const card = cardView(state(id), permissions().get(id))
    const action = card.installed && !card.reinstall ? "launch" : "install"

    if (
      !props.launchPermissions ||
      !props.agents.find((agent) => agent.id === id)?.canChat ||
      (action === "launch" && permissions().get(id) !== "ready")
    )
      return

    if (!update(id, { type: "start" })) return
    const request = { ...props.scope, id, action } as const
    const result = await props.rsm.agentAction(request).catch((): RsmAgentResult => ({ status: "failed" }))

    if (lifetime.signal.aborted) return

    if (result.status === "ready" && action === "launch") {
      const opened = await props
        .openDraft({ ...props.scope, id, localId: result.localId }, result.server)
        .catch(() => false)

      if (lifetime.signal.aborted) return

      if (!opened) {
        update(id, { type: "failed", reason: "project" })

        return
      }
    }

    update(id, result.status === "ready" ? { type: "done" } : { type: "failed", reason: result.status })
  }

  const tags = createMemo(() => [...new Set(props.agents.flatMap((agent) => agent.tags))])

  const visible = createMemo(() => {
    const query = view.query.trim().toLocaleLowerCase()

    return props.agents.filter(
      (agent) =>
        (view.filter === "all" || state(agent.id).installed === (view.filter === "installed")) &&
        (!view.tag || agent.tags.includes(view.tag)) &&
        agent.name.toLocaleLowerCase().includes(query),
    )
  })

  return (
    <Show
      when={props.agents.length}
      fallback={<p class="agent-catalog-empty">{language.t("agentsTools.catalog.empty")}</p>}
    >
      <div class="agent-catalog-toolbar">
        <TextInput
          type="search"
          appearance="large"
          surface="layer-1"
          class="agent-catalog-search"
          value={view.query}
          onInput={(event) => setView("query", event.currentTarget.value)}
          aria-label={language.t("agentsTools.catalog.search")}
          placeholder={language.t("agentsTools.catalog.search")}
          leadingIcon={<Icon name="magnifying-glass" size="small" />}
          showClearButton={!!view.query}
          onClearClick={() => setView("query", "")}
        />
        <Select
          options={[...filters]}
          current={view.filter}
          label={(value) => language.t(`agentsTools.catalog.${value}`)}
          onSelect={(value) => value && setView("filter", value)}
          aria-label={language.t("agentsTools.catalog.filter")}
        />
      </div>
      <Show when={tags().length}>
        <div
          class="agent-catalog-categories"
          role="group"
          aria-label={language.t("agentsTools.tabs.agents")}
          data-scrollable
        >
          <button type="button" aria-pressed={!view.tag} onClick={() => setView("tag", undefined)}>
            {language.t("agentsTools.catalog.all")}
          </button>
          <For each={tags()}>
            {(tag) => (
              <button type="button" aria-pressed={view.tag === tag} onClick={() => setView("tag", tag)}>
                {tag}
              </button>
            )}
          </For>
        </div>
      </Show>
      <Show
        when={visible().length}
        fallback={
          <div class="agent-catalog-empty">
            <Icon name="magnifying-glass" size="large" />
            <p role="status">{language.t("agentsTools.catalog.noMatches")}</p>
            <Button variant="ghost" onClick={() => setView({ query: "", filter: "all", tag: undefined })}>
              {language.t("common.reset")}
            </Button>
          </div>
        }
      >
        <ul class="agent-catalog-grid">
          <For each={visible()}>
            {(agent) => {
              const permission = () => (agent.canChat ? permissions().get(agent.id) : "forbidden")
              const card = () => cardView(state(agent.id), permission())

              return (
                <li class="agent-card" title={agent.description || undefined}>
                  <div class="agent-card-heading">
                    <CatalogAvatar agent={agent} rsm={props.rsm} />
                    <div class="agent-card-copy">
                      <h2>{agent.name || agent.id}</h2>
                      <Show when={agent.description}>
                        <p class="agent-card-description">{agent.description}</p>
                      </Show>
                    </div>
                  </div>
                  <div class="agent-card-tags">
                    <For each={agent.tags.slice(0, 3)}>{(tag) => <span title={tag}>{tag}</span>}</For>
                    <Show when={agent.tags.length > 3}>
                      <span class="agent-card-more-tags" title={agent.tags.slice(3).join(" · ")}>
                        +{agent.tags.length - 3}
                      </span>
                    </Show>
                  </div>
                  <Show when={agent.sap}>
                    <SapAssistant
                      account={props.account}
                      installed={card().installed && !card().reinstall}
                      allowed={permission() === "ready"}
                    />
                  </Show>
                  <div class="agent-card-footer">
                    <span class="agent-card-status" data-installed={card().installed}>
                      <Show when={card().installed}>
                        <Icon name="circle-check" size="small" />
                      </Show>
                      {language.t(
                        card().installed ? "agentsTools.catalog.installed" : "agentsTools.catalog.notInstalled",
                      )}
                    </span>
                    <Show
                      when={card().installed && !card().reinstall}
                      fallback={
                        <Button
                          class="agent-card-action"
                          variant="outline"
                          size="large"
                          disabled={card().busy || !agent.canChat || !props.launchPermissions}
                          aria-busy={card().busy}
                          onClick={() => void activate(agent.id)}
                        >
                          <Show when={card().busy} fallback={<Icon name="plus" size="small" />}>
                            <Loader />
                          </Show>
                          {language.t(card().busy ? "agentsTools.catalog.installing" : "agentsTools.catalog.install")}
                        </Button>
                      }
                    >
                      <Button
                        class="agent-card-action agent-card-launch"
                        variant="contrast"
                        size="large"
                        disabled={card().busy || permission() !== "ready"}
                        title={
                          card().error
                            ? language.t(agentActionError[card().error!])
                            : !props.launchPermissions
                              ? language.t("agentsTools.catalog.loading")
                              : undefined
                        }
                        aria-busy={card().busy}
                        aria-label={language.t("agentsTools.catalog.openAgent", { name: agent.name })}
                        onClick={() => void activate(agent.id)}
                      >
                        {language.t("agentsTools.catalog.open")}
                        <Show when={card().busy} fallback={<Icon name="arrow-right" size="small" />}>
                          <Loader />
                        </Show>
                      </Button>
                    </Show>
                  </div>
                  <Show when={card().error}>
                    {(reason) => (
                      <p class="agent-card-error" role="status">
                        {language.t(agentActionError[reason()])}
                      </p>
                    )}
                  </Show>
                </li>
              )
            }}
          </For>
        </ul>
      </Show>
    </Show>
  )
}

function CatalogAvatar(props: { agent: RsmWorkbenchAgent; rsm: RsmPlatform }) {
  const [image] = createResource(
    () => props.agent.avatar === "image" && props.agent.id,
    (id) => props.rsm.agentAvatar(id).catch(() => null),
  )

  const colors = ["blue", "purple", "cyan", "green", "orange", "pink"]

  const color = () =>
    colors[Array.from(props.agent.id).reduce((sum, char) => sum + char.codePointAt(0)!, 0) % colors.length]

  const fallback = () => (props.agent.avatar && props.agent.avatar !== "image" ? props.agent.avatar : props.agent.name)

  return (
    <Show
      when={image.state === "ready" && image.latest}
      fallback={
        <Avatar
          class="agent-card-avatar"
          fallback={fallback()}
          background={`var(--v2-avatar-bg-${color()})`}
          foreground="var(--v2-avatar-fg)"
        />
      }
    >
      {(src) => <Avatar class="agent-card-avatar" fallback={fallback()} src={src()} />}
    </Show>
  )
}
