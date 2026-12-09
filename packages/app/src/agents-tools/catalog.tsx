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
  RsmWorkbench,
  RsmWorkbenchAgent,
} from "@/runtime/platform/rsm"
import { createRsmAccount } from "@/runtime/rsm/account"

import { agentActionError, cardView, transition, type CardState } from "./machine"

type Scope = Pick<RsmAgentRequest, "origin" | "tenantId" | "userId">

export type OpenAgentDraft = (binding: Scope & { id: string; localId: string }, server: string) => Promise<boolean>

export function AgentCatalog(props: { openDraft: OpenAgentDraft }) {
  const language = useLanguage()
  const platform = usePlatform()
  const account = createRsmAccount()

  const scope = createMemo(
    () => {
      const status = account.status()

      if (!status?.account || !status.tenantId || status.permission?.status !== "verified" || !platform.rsm) return

      return { origin: status.origin, userId: status.account.userId, tenantId: status.tenantId }
    },
    undefined,
    { equals: (a, b) => a?.origin === b?.origin && a?.userId === b?.userId && a?.tenantId === b?.tenantId },
  )

  return (
    <div class="mx-auto w-full max-w-[1280px] space-y-4 p-5 text-[13px] leading-[var(--line-height-base)]">
      <Show
        when={scope()}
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
            {(rsm) => <AccountCatalog rsm={rsm()} scope={identity} openDraft={props.openDraft} />}
          </Show>
        )}
      </Show>
    </div>
  )
}

function AccountCatalog(props: { rsm: RsmPlatform; scope: Scope; openDraft: OpenAgentDraft }) {
  const language = useLanguage()

  const [directory, { refetch }] = createResource(async (): Promise<RsmWorkbench> => {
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
  rsm: RsmPlatform
  scope: Scope
  openDraft: OpenAgentDraft
}) {
  const language = useLanguage()
  const [view, setView] = createStore<{ query: string; filter: Filter }>({ query: "", filter: "all" })

  const [cards, setCards] = createSignal(new Map<string, CardState>())
  const lifetime = new AbortController()
  onCleanup(() => lifetime.abort())

  const initial = new Set(props.installed)
  const state = (id: string): CardState => cards().get(id) ?? { status: "idle", installed: initial.has(id) }

  const update = (id: string, event: Parameters<typeof transition>[1]) => {
    const previous = state(id)
    const next = transition(previous, event)

    if (previous === next) return false
    setCards((map) => new Map(map).set(id, next))

    return true
  }

  async function activate(id: string) {
    const card = cardView(state(id))
    const action = card.installed && !card.reinstall ? "launch" : "install"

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

  const visible = createMemo(() => {
    const query = view.query.trim().toLocaleLowerCase()

    return props.agents.filter(
      (agent) =>
        (view.filter === "all" || state(agent.id).installed === (view.filter === "installed")) &&
        agent.name.toLocaleLowerCase().includes(query),
    )
  })

  return (
    <Show when={props.agents.length} fallback={<p>{language.t("agentsTools.catalog.empty")}</p>}>
      <div class="flex flex-wrap items-center gap-2">
        <TextInput
          type="search"
          value={view.query}
          onInput={(event) => setView("query", event.currentTarget.value)}
          aria-label={language.t("agentsTools.catalog.search")}
          placeholder={language.t("agentsTools.catalog.search")}
          leadingIcon={<Icon name="magnifying-glass" size="small" />}
        />
        <Select
          options={[...filters]}
          current={view.filter}
          label={(value) => language.t(`agentsTools.catalog.${value}`)}
          onSelect={(value) => value && setView("filter", value)}
          aria-label={language.t("agentsTools.catalog.filter")}
        />
      </div>
      <Show when={visible().length} fallback={<p role="status">{language.t("agentsTools.catalog.noMatches")}</p>}>
        <ul class="grid grid-cols-[repeat(auto-fill,minmax(min(100%,250px),1fr))] gap-3">
          <For each={visible()}>
            {(agent) => {
              const card = () => cardView(state(agent.id))

              return (
                <li class="relative flex min-w-0 flex-col gap-3 rounded-lg border border-v2-border-border-base p-4">
                  <div class="flex items-center gap-2">
                    <Show
                      when={agent.avatar === "image"}
                      fallback={<Avatar size="normal" fallback={agent.avatar || agent.name} />}
                    >
                      <UploadedAvatar agent={agent} rsm={props.rsm} />
                    </Show>
                    <h2 class="break-words font-medium">{agent.name || agent.id}</h2>
                  </div>
                  <Show when={agent.description}>
                    <p class="line-clamp-3 text-v2-text-text-muted" title={agent.description}>
                      {agent.description}
                    </p>
                  </Show>
                  <Show when={agent.tags.length}>
                    <div class="flex flex-wrap gap-1">
                      <For each={agent.tags}>
                        {(tag) => (
                          <span class="rounded border border-v2-border-border-base px-1.5 text-xs text-v2-text-text-muted">
                            {tag}
                          </span>
                        )}
                      </For>
                    </div>
                  </Show>
                  <div class="mt-auto flex items-center justify-between gap-2 border-t border-v2-border-border-base pt-3">
                    <span class="text-v2-text-text-muted">
                      {language.t(
                        card().installed ? "agentsTools.catalog.installed" : "agentsTools.catalog.notInstalled",
                      )}
                    </span>
                    <Show
                      when={card().installed && !card().reinstall}
                      fallback={
                        <Button size="small" disabled={card().busy} onClick={() => void activate(agent.id)}>
                          {language.t(card().busy ? "agentsTools.catalog.installing" : "agentsTools.catalog.install")}
                        </Button>
                      }
                    >
                      <button
                        type="button"
                        class="rounded text-v2-text-text-base after:absolute after:inset-0 after:rounded-lg focus-visible:after:outline"
                        disabled={card().busy}
                        aria-label={language.t("agentsTools.catalog.openAgent", { name: agent.name })}
                        onClick={() => void activate(agent.id)}
                      >
                        {language.t("agentsTools.catalog.open")}
                      </button>
                    </Show>
                  </div>
                  <Show when={card().error}>
                    {(reason) => <p role="status">{language.t(agentActionError[reason()])}</p>}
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

function UploadedAvatar(props: { agent: RsmWorkbenchAgent; rsm: RsmPlatform }) {
  const [image] = createResource(() => props.rsm.agentAvatar(props.agent.id).catch(() => null))

  return (
    <Show
      when={image.state === "ready" && image.latest}
      fallback={<Avatar size="normal" fallback={props.agent.name} />}
    >
      {(src) => <Avatar size="normal" fallback={props.agent.name} src={src()} />}
    </Show>
  )
}
