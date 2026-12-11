import { Tabs } from "@opencode/ui/tabs"
import { For, Show } from "solid-js"
import { useLanguage } from "@/runtime/i18n/language"
import { CollapsedSidebarToggleSpace } from "@/shell/sidebar-toggle"
import { usePlatform } from "@/runtime/platform/platform"
import { installedAgentDraft } from "./draft"
import { useTabs } from "@/shell/tabs/tabs"
import { AgentCatalog, type OpenAgentDraft } from "./catalog"
import { SkillCatalog } from "./skills"
import { ToolCatalog } from "./tools"

const sections = ["agents", "skills", "tools"] as const

export function AgentsToolsScreen() {
  const language = useLanguage()
  const platform = usePlatform()
  const tabs = useTabs()

  const openDraft: OpenAgentDraft = async (binding, server) => {
    const draft = platform.rsm && (await installedAgentDraft(platform.rsm, binding, server))

    if (!draft) return false
    await tabs.newDraft(draft)

    return true
  }

  return (
    <section class="mx-[var(--shell-inline-inset,8px)] mb-[var(--shell-bottom-inset,8px)] mt-[var(--shell-top-inset,8px)] flex min-h-0 flex-1 flex-col self-stretch rounded-[10px] bg-v2-background-bg-base shadow-[var(--v2-elevation-raised)]">
      <header data-tauri-drag-region class="flex h-12 shrink-0 items-center gap-2 px-3">
        <CollapsedSidebarToggleSpace />
        <h1 class="truncate text-[13px] font-medium leading-[var(--line-height-compact)]">
          {language.t("sidebar.agentsAndTools")}
        </h1>
      </header>
      <Tabs variant="line" defaultValue="agents" class="min-h-0 flex-1">
        <Tabs.List aria-label={language.t("sidebar.agentsAndTools")} class="px-3">
          <For each={sections}>
            {(tab) => <Tabs.Trigger value={tab}>{language.t(`agentsTools.tabs.${tab}`)}</Tabs.Trigger>}
          </For>
        </Tabs.List>
        <For each={sections}>
          {(tab) => (
            <Tabs.Content value={tab} aria-label={language.t(`agentsTools.tabs.${tab}`)}>
              <Show when={tab === "agents"}>
                <AgentCatalog openDraft={openDraft} />
              </Show>
              <Show when={tab === "skills"}>
                <SkillCatalog />
              </Show>
              <Show when={tab === "tools"}>
                <ToolCatalog />
              </Show>
            </Tabs.Content>
          )}
        </For>
      </Tabs>
    </section>
  )
}
