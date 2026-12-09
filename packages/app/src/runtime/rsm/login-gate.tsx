import { Button } from "@opencode/ui/button"
import { Mark } from "@opencode/ui/logo"
import { createEffect, createSignal, For, Match, Show, Switch } from "solid-js"
import { useLanguage } from "@/runtime/i18n/language"
import { usePlatform } from "@/runtime/platform/platform"
import type { RsmStatus } from "@/runtime/platform/rsm"
import { createRsmAccount, rsmFailureKey } from "@/runtime/rsm/account"
import "./login-gate.css"

/**
 * Whether the account gate owns the window.
 *
 * The gate appears the moment the app opens, before any session exists, and only when the enterprise account is
 * enabled: every other build renders the workspace as it always did. A sign-out, a refused authorization and a
 * tenant that still has to be chosen are all states of the same screen, not errors to explain away elsewhere.
 */
export function rsmGateStage(status: RsmStatus | undefined): "none" | "login" | "tenant" {
  if (!status?.enabled) return "none"

  if (status.phase !== "signed-in") return "login"

  // A single tenant is selected without asking; several need the user's choice before tenant work starts.
  if (!status.account?.mustChangePassword && status.tenants.length > 1 && !status.tenantId) return "tenant"

  return "none"
}

/**
 * The first screen of the desktop app in enterprise mode.
 *
 * The password is typed into the system browser on the server's own origin, so this window never sees a credential.
 * The browser round trip returns through the loopback listener in the main process; the published snapshot is what
 * tells this screen that the desktop session is now established.
 */
export function RsmLoginGate() {
  const platform = usePlatform()
  const language = useLanguage()
  const account = createRsmAccount()
  const [origin, setOrigin] = createSignal("")
  const [edited, setEdited] = createSignal(false)
  const [starting, setStarting] = createSignal(false)
  const [error, setError] = createSignal<string>()

  const status = account.status
  const phase = () => status()?.phase ?? "signed-out"
  const stage = () => rsmGateStage(status())
  const busy = () => starting() || phase() === "authorizing" || phase() === "verifying"

  // The published origin seeds the field until the user types; after that it is theirs until the call returns.
  createEffect(() => {
    const published = status()?.origin

    if (!edited() && published) setOrigin(published)
  })

  const start = async (event: SubmitEvent) => {
    event.preventDefault()
    const rsm = platform.rsm
    const next = origin().trim()

    if (!rsm || busy() || !next) return

    setError(undefined)
    setStarting(true)

    try {
      await rsm.setServer(next)
      await rsm.login()
    } catch {
      // The broker refuses an address it cannot normalize; either way the address is what to look at.
      setError(language.t("rsm.login.startFailed"))
    } finally {
      setStarting(false)
    }
  }

  const title = () => (stage() === "tenant" ? language.t("rsm.login.tenantTitle") : language.t("rsm.login.title"))

  const description = () =>
    stage() === "tenant" ? language.t("rsm.login.tenantDescription") : language.t("rsm.login.description")

  return (
    <div data-component="rsm-login-gate" data-tauri-drag-region>
      <div data-slot="card">
        <Mark class="login-gate-mark" />
        <div data-slot="heading">
          <h1>{title()}</h1>
          <p>{description()}</p>
        </div>
        <Switch>
          <Match when={stage() === "tenant"}>
            <div data-slot="tenants">
              <For each={status()?.tenants ?? []}>
                {(tenant) => (
                  <Button
                    variant="outline"
                    size="large"
                    data-action="rsm-login-tenant"
                    disabled={busy()}
                    onClick={() => account.selectTenant(tenant.id)}
                  >
                    {tenant.name} ({tenant.code})
                  </Button>
                )}
              </For>
            </div>
          </Match>
          <Match when={true}>
            <form data-slot="form" onSubmit={start}>
              <label for="rsm-login-origin">{language.t("rsm.login.serverLabel")}</label>
              <input
                id="rsm-login-origin"
                type="url"
                required
                maxlength={2048}
                spellcheck={false}
                autocomplete="url"
                placeholder="https://ai.example.com"
                value={origin()}
                disabled={busy()}
                onInput={(event) => {
                  setEdited(true)
                  setOrigin(event.currentTarget.value)
                  setError(undefined)
                }}
              />
              <p data-slot="hint">{language.t("rsm.login.serverHint")}</p>
              <Show when={error()}>{(message) => <p data-slot="error" role="alert">{message()}</p>}</Show>
              <Show when={status()?.failure}>
                {(failure) => <p data-slot="error" role="alert">{language.t(rsmFailureKey(failure()))}</p>}
              </Show>
              <Show when={phase() === "verifying"}>
                <p data-slot="status" role="status">{language.t("rsm.login.verifying")}</p>
              </Show>
              <Show when={phase() === "authorizing"}>
                <p data-slot="status" role="status">{language.t("rsm.login.waiting")}</p>
              </Show>
              <Button
                type="submit"
                variant="contrast"
                size="large"
                data-action="rsm-login-submit"
                disabled={busy() || !origin().trim()}
              >
                {starting() ? language.t("rsm.login.checking") : language.t("rsm.login.submit")}
              </Button>
              <Show when={phase() === "authorizing" || phase() === "verifying"}>
                <Button variant="ghost" data-action="rsm-login-cancel" onClick={() => account.cancel()}>
                  {language.t("rsm.login.cancel")}
                </Button>
              </Show>
            </form>
          </Match>
        </Switch>
      </div>
    </div>
  )
}
