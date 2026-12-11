import { Icon } from "@opencode/ui/icon"
import { createMemo, For, Show } from "solid-js"
import { useLanguage } from "@/runtime/i18n/language"
import { CatalogFallback, useAgentCatalog } from "./catalog-source"
import "./catalog.css"

/**
 * The tools the enterprise server declares for each installed agent, and the MCP servers this desktop adds for it.
 *
 * The declared list is the server's catalog, refreshed on each read; the MCP section reports what this host connects
 * on the agent's behalf, which reaches the agent without the server listing it.
 */
export function ToolCatalog() {
  const source = useAgentCatalog()
  const language = useLanguage()

  const agents = createMemo(() => source.agents().filter((agent) => agent.tools.length > 0 || agent.mcp.length > 0))

  return (
    <div class="agent-catalog">
      <Show when={source.state() === "ready"} fallback={<CatalogFallback source={source} />}>
        <Show
          when={agents().length > 0}
          fallback={<p class="agent-catalog-empty">{language.t("agentsTools.catalog.noAgents")}</p>}
        >
          <For each={agents()}>
            {(agent) => (
              <section class="agent-catalog-group">
                <h2 class="agent-catalog-heading">{agent.name || agent.id}</h2>
                <h3 class="agent-catalog-subheading">{language.t("agentsTools.tools.declared")}</h3>
                <Show
                  when={agent.tools.length > 0}
                  fallback={<p class="agent-catalog-note">{language.t("agentsTools.tools.empty")}</p>}
                >
                  <ul class="agent-catalog-skills">
                    <For each={agent.tools}>
                      {(tool) => (
                        <li class="agent-catalog-skill">
                          <Icon name="terminal" class="text-v2-icon-icon-muted shrink-0" />
                          <div class="agent-catalog-skill-copy">
                            <span class="agent-catalog-skill-name">{tool.id}</span>
                            <span class="agent-catalog-skill-meta">
                              {tool.required
                                ? language.t("agentsTools.catalog.required")
                                : language.t("agentsTools.catalog.optional")}
                              {` · ${tool.execution} · ${tool.compatibility}`}
                            </span>
                          </div>
                        </li>
                      )}
                    </For>
                  </ul>
                </Show>
                <Show when={!agent.toolsEnumerated}>
                  <p class="agent-catalog-note">{language.t("agentsTools.tools.incomplete")}</p>
                </Show>
                <h3 class="agent-catalog-subheading">{language.t("agentsTools.tools.servers")}</h3>
                <Show
                  when={agent.mcp.length > 0}
                  fallback={<p class="agent-catalog-note">{language.t("agentsTools.tools.mcpEmpty")}</p>}
                >
                  <ul class="agent-catalog-skills">
                    <For each={agent.mcp}>
                      {(server) => (
                        <li class="agent-catalog-skill">
                          <Icon name="mcp" class="text-v2-icon-icon-muted shrink-0" />
                          <div class="agent-catalog-skill-copy">
                            <span class="agent-catalog-skill-name">{server}</span>
                          </div>
                        </li>
                      )}
                    </For>
                  </ul>
                </Show>
              </section>
            )}
          </For>
        </Show>
      </Show>
    </div>
  )
}
