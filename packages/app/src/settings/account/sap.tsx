import { Button } from "@opencode/ui/button"
import { Component, createEffect, createSignal, For, Show } from "solid-js"
import { useLanguage } from "@/runtime/i18n/language"
import type { RsmSapServer, RsmSapSettings } from "@/runtime/platform/rsm"
import type { RsmAccountStore } from "@/runtime/rsm/account"
import { SettingsList } from "@/settings/list"
import { SettingsRow } from "@/settings/row"
import "@/settings/settings.css"
import "./account.css"

type Draft = {
  enabled: boolean
  root: string
  abapPort: number
  pyrfcPort: number
  host: string
  port: number
  sysnr: string
  client: string
  user: string
  password: string
  https: boolean
  insecure: boolean
  language: string
  agents: string
}

const fromSettings = (settings: RsmSapSettings): Draft => ({
  enabled: settings.enabled,
  root: settings.root,
  abapPort: settings.abapPort,
  pyrfcPort: settings.pyrfcPort,
  host: settings.host,
  port: settings.port,
  sysnr: settings.sysnr,
  client: settings.client,
  user: settings.user,
  password: "",
  https: settings.https,
  insecure: settings.insecure,
  language: settings.language,
  agents: settings.agents.join(", "),
})

/**
 * The local SAP gateways and the SAP connection their tools connect with.
 *
 * This is independent of the enterprise sign-in: the gateways start with the desktop, and the assistant that receives
 * their tools is matched by the agent names in this form.
 */
export const SettingsSap: Component<{ account: RsmAccountStore }> = (props) => {
  const language = useLanguage()
  const [draft, setDraft] = createSignal<Draft>()
  const status = () => props.account.sap()

  // The published snapshot is the truth; the draft is only replaced when it does not exist yet, so a broadcast while
  // the user edits a field does not clobber the edit.
  createEffect(() => {
    const current = status()

    if (current && !draft()) setDraft(fromSettings(current.settings))
  })

  const field = <Key extends keyof Draft>(key: Key, value: Draft[Key]) =>
    setDraft((current) => current && { ...current, [key]: value })

  const number = (key: "abapPort" | "pyrfcPort" | "port", raw: string) => {
    const value = Number(raw)

    if (Number.isInteger(value) && value > 0) field(key, value)
  }

  const save = () => {
    const current = draft()

    if (!current) return

    // An empty field means "keep the stored password", so clearing it by accident cannot wipe the credential.
    const settings = {
      enabled: current.enabled,
      root: current.root,
      abapPort: current.abapPort,
      pyrfcPort: current.pyrfcPort,
      host: current.host,
      port: current.port,
      sysnr: current.sysnr,
      client: current.client,
      user: current.user,
      https: current.https,
      insecure: current.insecure,
      language: current.language,
      agents: current.agents
        .split(",")
        .map((item) => item.trim())
        .filter((item) => item.length > 0),
    }

    void props.account
      .saveSap(current.password.length > 0 ? { ...settings, password: current.password } : settings)
      ?.then((saved) => {
        if (saved) setDraft((value) => value && { ...value, password: "" })
      })
  }

  return (
    <Show when={status()}>
      <div class="settings-section">
        <SettingsList>
          <SettingsRow
            align="start"
            title={language.t("settings.account.sap.title")}
            description={language.t("settings.account.sap.description")}
          >
            <div class="settings-sap-actions">
              <label class="settings-sap-check">
                <input
                  type="checkbox"
                  checked={draft()?.enabled ?? true}
                  disabled={!draft()}
                  onChange={(event) => field("enabled", event.currentTarget.checked)}
                />
                <span>{language.t("settings.account.sap.enabled")}</span>
              </label>
              <Button
                data-action="settings-sap-restart"
                variant="outline"
                disabled={props.account.sapBusy()}
                onClick={() => props.account.restartSap()}
              >
                {language.t("settings.account.sap.restart")}
              </Button>
              <Button
                data-action="settings-sap-save"
                variant="contrast"
                disabled={!draft() || props.account.sapBusy()}
                onClick={save}
              >
                {language.t("settings.account.sap.save")}
              </Button>
            </div>
          </SettingsRow>

          <SettingsRow
            align="start"
            title={language.t("settings.account.sap.root")}
            description={
              status()?.settings.configured
                ? language.t("settings.account.sap.rootReady")
                : language.t("settings.account.sap.rootMissing")
            }
          >
            <input
              class="settings-sap-input settings-sap-input--wide"
              spellcheck={false}
              value={draft()?.root ?? ""}
              onInput={(event) => field("root", event.currentTarget.value)}
            />
          </SettingsRow>

          <SettingsRow
            align="start"
            title={language.t("settings.account.sap.connection")}
            description={language.t("settings.account.sap.connectionDescription")}
          >
            <div class="settings-sap-grid">
              <label class="settings-sap-field">
                <span>{language.t("settings.account.sap.host")}</span>
                <input
                  class="settings-sap-input"
                  spellcheck={false}
                  value={draft()?.host ?? ""}
                  onInput={(event) => field("host", event.currentTarget.value)}
                />
              </label>
              <label class="settings-sap-field">
                <span>{language.t("settings.account.sap.port")}</span>
                <input
                  class="settings-sap-input"
                  inputmode="numeric"
                  value={draft()?.port ?? 0}
                  onInput={(event) => number("port", event.currentTarget.value)}
                />
              </label>
              <label class="settings-sap-field">
                <span>{language.t("settings.account.sap.client")}</span>
                <input
                  class="settings-sap-input"
                  spellcheck={false}
                  value={draft()?.client ?? ""}
                  onInput={(event) => field("client", event.currentTarget.value)}
                />
              </label>
              <label class="settings-sap-field">
                <span>{language.t("settings.account.sap.user")}</span>
                <input
                  class="settings-sap-input"
                  spellcheck={false}
                  autocomplete="off"
                  value={draft()?.user ?? ""}
                  onInput={(event) => field("user", event.currentTarget.value)}
                />
              </label>
              <label class="settings-sap-field">
                <span>{language.t("settings.account.sap.password")}</span>
                <input
                  class="settings-sap-input"
                  type="password"
                  autocomplete="off"
                  placeholder={
                    status()?.settings.hasPassword ? language.t("settings.account.sap.passwordStored") : undefined
                  }
                  value={draft()?.password ?? ""}
                  onInput={(event) => field("password", event.currentTarget.value)}
                />
              </label>
              <label class="settings-sap-field">
                <span>{language.t("settings.account.sap.sysnr")}</span>
                <input
                  class="settings-sap-input"
                  spellcheck={false}
                  value={draft()?.sysnr ?? ""}
                  onInput={(event) => field("sysnr", event.currentTarget.value)}
                />
              </label>
              <label class="settings-sap-field">
                <span>{language.t("settings.account.sap.language")}</span>
                <input
                  class="settings-sap-input"
                  spellcheck={false}
                  value={draft()?.language ?? ""}
                  onInput={(event) => field("language", event.currentTarget.value)}
                />
              </label>
            </div>
          </SettingsRow>

          <SettingsRow
            align="start"
            title={language.t("settings.account.sap.gateways")}
            description={language.t("settings.account.sap.gatewaysDescription")}
          >
            <div class="settings-sap-grid">
              <label class="settings-sap-field">
                <span>{language.t("settings.account.sap.abapPort")}</span>
                <input
                  class="settings-sap-input"
                  inputmode="numeric"
                  value={draft()?.abapPort ?? 0}
                  onInput={(event) => number("abapPort", event.currentTarget.value)}
                />
              </label>
              <label class="settings-sap-field">
                <span>{language.t("settings.account.sap.pyrfcPort")}</span>
                <input
                  class="settings-sap-input"
                  inputmode="numeric"
                  value={draft()?.pyrfcPort ?? 0}
                  onInput={(event) => number("pyrfcPort", event.currentTarget.value)}
                />
              </label>
              <div class="settings-sap-checks">
                <label class="settings-sap-check">
                  <input
                    type="checkbox"
                    checked={draft()?.https ?? true}
                    onChange={(event) => field("https", event.currentTarget.checked)}
                  />
                  <span>{language.t("settings.account.sap.https")}</span>
                </label>
                <label class="settings-sap-check">
                  <input
                    type="checkbox"
                    checked={draft()?.insecure ?? false}
                    onChange={(event) => field("insecure", event.currentTarget.checked)}
                  />
                  <span>{language.t("settings.account.sap.insecure")}</span>
                </label>
              </div>
            </div>
          </SettingsRow>

          <SettingsRow
            align="start"
            title={language.t("settings.account.sap.agents")}
            description={language.t("settings.account.sap.agentsDescription")}
          >
            <input
              class="settings-sap-input settings-sap-input--wide"
              spellcheck={false}
              value={draft()?.agents ?? ""}
              onInput={(event) => field("agents", event.currentTarget.value)}
            />
          </SettingsRow>

          <For each={status()?.servers ?? []}>
            {(server) => (
              <SettingsRow
                align="start"
                title={language.t("settings.account.sap.server", { id: server.id })}
                description={server.detail ?? server.url}
              >
                <span class="settings-account-tag">{serverText(server)}</span>
              </SettingsRow>
            )}
          </For>
        </SettingsList>

        <Show when={props.account.sapError()}>
          {(key) => <p class="settings-account-notice">{language.t(key())}</p>}
        </Show>
      </div>
    </Show>
  )

  function serverText(server: RsmSapServer) {
    return language.t(`settings.account.sap.state.${server.status}`)
  }
}
