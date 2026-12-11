import { Icon } from "@opencode/ui/icon"
import { createMemo, For, Show } from "solid-js"
import { useLanguage } from "@/runtime/i18n/language"
import { CatalogFallback, useAgentCatalog } from "./catalog-source"
import "./catalog.css"

/**
 * The skills the enterprise server declares for each installed agent.
 *
 * Nothing here reads the local runtime: a skill shows because the server's manifest lists it, so the screen answers
 * with what the server distributes rather than with whatever this host happens to have on disk.
 */
export function SkillCatalog() {
  const source = useAgentCatalog()
  const language = useLanguage()

  // An agent that declares no skill still needs its section when the server withheld or rejected one: that is the
  // answer the user came for.
  const agents = createMemo(() =>
    source.agents().filter((agent) => agent.skills.length > 0 || agent.withheld.length > 0 || agent.invalid.length > 0),
  )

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
                <Show
                  when={agent.skills.length > 0}
                  fallback={<p class="agent-catalog-note">{language.t("agentsTools.skills.empty")}</p>}
                >
                  <ul class="agent-catalog-skills">
                    <For each={agent.skills}>
                      {(skill) => (
                        <li class="agent-catalog-skill">
                          <Icon name="post-skill" class="text-v2-icon-icon-muted shrink-0" />
                          <div class="agent-catalog-skill-copy">
                            <span class="agent-catalog-skill-name">{skill.name}</span>
                            <Show when={skill.description}>
                              {(description) => (
                                <span class="agent-catalog-skill-description">{description()}</span>
                              )}
                            </Show>
                            <span class="agent-catalog-skill-meta">
                              {language.t("agentsTools.skills.files", { count: skill.files })}
                              <Show when={skill.dependencies.length > 0}>
                                {` · ${language.t("agentsTools.skills.dependencies", { list: skill.dependencies.join(", ") })}`}
                              </Show>
                            </span>
                            <Show when={skill.missing.length > 0}>
                              <span class="agent-catalog-skill-warning">
                                {language.t("agentsTools.skills.missing", { list: skill.missing.join(", ") })}
                              </span>
                            </Show>
                          </div>
                        </li>
                      )}
                    </For>
                  </ul>
                </Show>
                <Show when={agent.withheld.length > 0}>
                  <p class="agent-catalog-note">
                    {language.t("agentsTools.skills.withheld", { list: agent.withheld.join(", ") })}
                  </p>
                </Show>
                <Show when={agent.invalid.length > 0}>
                  <p class="agent-catalog-note">
                    {language.t("agentsTools.skills.invalid", {
                      list: agent.invalid.map((item) => `${item.id} (${item.code})`).join(", "),
                    })}
                  </p>
                </Show>
              </section>
            )}
          </For>
        </Show>
      </Show>
    </div>
  )
}
