import { Button } from "@opencode/ui/button"
import { Checkbox } from "@opencode/ui/checkbox"
import { useDialog } from "@opencode/ui/context/dialog"
import { Dialog, DialogBody, DialogFooter, DialogHeader, DialogTitle } from "@opencode/ui/dialog"
import { Icon } from "@opencode/ui/icon"
import { IconButton } from "@opencode/ui/icon-button"
import { Loader } from "@opencode/ui/loader"
import { createEffect, createMemo, createSignal, createUniqueId, For, on, onCleanup, Show } from "solid-js"
import { createStore } from "solid-js/store"
import { useLanguage } from "@/runtime/i18n/language"
import type { RsmSapConnection, RsmSapInput, RsmSapResult, RsmSapServer } from "@/runtime/platform/rsm"
import { type RsmAccountStore, sapErrorKey } from "@/runtime/rsm/account"
import { configured, live } from "@/runtime/rsm/sap"
import { type SapEvent, type SapState, transition, view } from "./sap-machine"

export function SapIcon() {
  return (
    <span class="sap-icon" aria-hidden="true">
      <svg
        width="20"
        height="20"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        stroke-width="2"
        stroke-linecap="round"
      >
        <path d="M8 3v5m8-5v5M4 9h16M6 9v3a6 6 0 0 0 12 0V9m-6 9v4" />
      </svg>
    </span>
  )
}

function createCheck(account: RsmAccountStore, scope: string, id: RsmSapInput["gateway"]) {
  const [state, setState] = createSignal<SapState>({ type: "idle" })

  const send = (event: SapEvent) => {
    const current = state()
    const next = transition(current, event)
    setState(next)

    return current !== next
  }

  onCleanup(() => send({ type: "dispose" }))

  return {
    status: createMemo(() => view(state(), id)),
    send,
    test(input: RsmSapInput) {
      const attempt = Symbol()

      if (!send({ type: "test", attempt })) return
      const request = account.testSap(scope, input)

      if (!request) return send({ type: "failed", attempt, key: "settings.account.sap.unavailable" })
      void request.then(
        (result) => send({ type: "tested", attempt, result }),
        (error) => send({ type: "failed", attempt, key: sapErrorKey(error) }),
      )
    },
  }
}

export function SapCard(props: {
  account: RsmAccountStore
  scope: string
  server: RsmSapServer
  connection: RsmSapConnection
  busy: boolean
}) {
  const language = useLanguage()
  const dialog = useDialog()
  const id = props.server.id
  const name = language.t("settings.account.sap.server", { id })
  const check = createCheck(props.account, props.scope, id)
  const ready = () => configured(props.connection)
  const busy = () => props.busy || check.status().busy

  const message = () => {
    if (check.status().testing) return language.t("settings.account.sap.testing")
    const key = check.status().message

    if (key) return language.t(key)

    return language.t(ready() ? "settings.account.sap.configured" : "settings.account.sap.pending")
  }

  createEffect(
    on(
      () => JSON.stringify(props.connection),
      () => check.send({ type: "reset" }),
      { defer: true },
    ),
  )

  function edit() {
    const saved = props.connection
    const scope = props.scope
    void dialog.push(() => (
      <SapDialog
        account={props.account}
        scope={scope}
        saved={saved}
        onSave={(result) => check.send({ type: "changed", result })}
      />
    ))
  }

  function test() {
    const { hasPassword, ...input } = props.connection

    if (hasPassword) check.test(input)
  }

  return (
    <section class="sap-card" aria-label={name}>
      <div class="flex items-start gap-2.5">
        <SapIcon />
        <div class="flex min-w-0 flex-1 flex-col gap-0.5">
          <h4 class="sap-title">{name}</h4>
          <span class="text-12-regular text-v2-text-text-muted">{language.t("settings.account.sap.service")}</span>
        </div>
        <span class="sap-tag" data-active={live(props.server)}>
          {language.t(
            props.server.status === "running"
              ? "settings.account.sap.active"
              : `settings.account.sap.state.${props.server.status}`,
          )}
        </span>
      </div>
      <div class="sap-indicator" role="status" data-tone={ready() ? check.status().tone : "warning"}>
        {message()}
      </div>
      <Show when={props.server.status === "external"}>
        <span class="text-12-regular text-v2-text-text-muted">{language.t("settings.account.sap.external")}</span>
      </Show>
      <div class="mt-auto flex flex-wrap items-center gap-2">
        <Button variant="contrast" disabled={busy()} onClick={edit}>
          {language.t("settings.providers.tag.config")}
        </Button>
        <Button variant="outline" disabled={!ready() || busy()} onClick={test}>
          <Show when={check.status().testing}>
            <Loader />
          </Show>
          {language.t("settings.account.sap.test")}
        </Button>
        <Show when={props.server.status === "detected"}>
          <Button variant="outline" disabled={busy()} onClick={() => void props.account.controlSap("external", id)}>
            {language.t("settings.account.sap.accept")}
          </Button>
        </Show>
        <Show when={props.server.issue}>
          <Button variant="outline" disabled={busy()} onClick={() => void props.account.controlSap("start", id)}>
            {language.t("common.retry")}
          </Button>
        </Show>
      </div>
    </section>
  )
}

function SapDialog(props: {
  account: RsmAccountStore
  scope: string
  saved: RsmSapConnection
  onSave: (result?: RsmSapResult) => void
}) {
  const dialog = useDialog()
  const language = useLanguage()
  const form = createUniqueId()
  const saved = props.saved
  const rfc = saved.gateway === "pyrfc"
  const check = createCheck(props.account, props.scope, saved.gateway)

  const [draft, setDraft] = createStore({
    address: saved.address,
    client: saved.client || "100",
    sysnr: saved.sysnr || "00",
    language: saved.address ? saved.language.toUpperCase() : language.locale().startsWith("zh") ? "ZH" : "EN",
    user: saved.user,
    password: "",
    verifySSL: saved.verifySSL,
    reveal: false,
  })

  const options = [...new Set(["ZH", "EN", "DE", "JA", "FR", "ES", "KO", "PT", "IT", draft.language])].filter((code) =>
    /^[A-Z]{2}$/.test(code),
  )

  const names = new Intl.DisplayNames(language.locale(), { type: "language" })

  const same = () =>
    draft.address.trim() === saved.address &&
    draft.client.trim() === saved.client &&
    draft.user.trim() === saved.user &&
    draft.sysnr === saved.sysnr &&
    (draft.verifySSL || !saved.verifySSL)

  const reuse = () => saved.hasPassword && same()
  const busy = () => check.status().busy || props.account.sapBusy() || !!props.account.sap()?.operation

  const input = (): RsmSapInput => ({
    gateway: saved.gateway,
    address: draft.address.trim(),
    sysnr: draft.sysnr,
    client: draft.client,
    language: draft.language,
    user: draft.user.trim(),
    verifySSL: draft.verifySSL,
    ...(draft.password && { password: draft.password }),
  })

  createEffect(() => {
    if (props.account.sap()?.scope !== props.scope || !props.account.sap()?.settings.configured) dialog.close()
  })

  async function save() {
    const attempt = Symbol()

    if (!check.send({ type: "save", attempt })) return
    const ok = await props.account.saveSap({ connection: input() }, props.scope)

    if (!ok)
      return check.send({ type: "failed", attempt, key: props.account.sapError() ?? "settings.account.sap.failed" })

    if (!check.send({ type: "saved", attempt })) return
    props.onSave(check.status().result)
    dialog.close()
  }

  return (
    <Dialog fit containerClass="sap-dialog">
      <DialogHeader>
        <DialogTitle>
          <span class="sap-title flex items-center gap-2.5">
            <SapIcon />
            {language.t("settings.account.sap.edit", { id: saved.gateway })}
          </span>
        </DialogTitle>
      </DialogHeader>
      <DialogBody>
        <form
          id={form}
          class="sap-form"
          autocomplete="off"
          onInput={() => check.send({ type: "reset" })}
          onSubmit={(event) => {
            event.preventDefault()

            if (busy()) return

            if (event.submitter?.dataset.action === "sap-test") return check.test(input())
            void save()
          }}
        >
          <fieldset class="sap-fields" disabled={busy()}>
            <label classList={{ "sap-wide": !rfc }}>
              {language.t(rfc ? "settings.account.sap.host" : "settings.account.sap.address")}
              <input
                required
                type={rfc ? "text" : "url"}
                placeholder={rfc ? "sap.example.com" : "https://sap.example.com:44300"}
                value={draft.address}
                onInput={(event) => setDraft("address", event.currentTarget.value)}
              />
            </label>
            <Show when={rfc}>
              <label>
                {language.t("settings.account.sap.sysnr")}
                <input
                  required
                  inputmode="numeric"
                  maxlength={2}
                  pattern="[0-9]{2}"
                  value={draft.sysnr}
                  onInput={(event) => setDraft("sysnr", event.currentTarget.value)}
                />
              </label>
            </Show>
            <label>
              {language.t("settings.account.sap.client")}
              <input
                required
                inputmode="numeric"
                maxlength={3}
                pattern="[0-9]{3}"
                value={draft.client}
                onInput={(event) => setDraft("client", event.currentTarget.value)}
              />
            </label>
            <label>
              {language.t("settings.account.sap.language")}
              <select onChange={(event) => setDraft("language", event.currentTarget.value)}>
                <For each={options}>
                  {(code) => (
                    <option value={code} selected={draft.language === code}>
                      {language.t("settings.account.sap.languageOption", {
                        name: names.of(code.toLowerCase()) ?? code,
                        code,
                      })}
                    </option>
                  )}
                </For>
              </select>
            </label>
            <label>
              {language.t("settings.account.sap.user")}
              <input
                required
                placeholder={language.t("settings.account.sap.enterUser")}
                value={draft.user}
                onInput={(event) => setDraft("user", event.currentTarget.value)}
              />
            </label>
            <div class="relative">
              <label>
                {language.t("settings.account.sap.password")}
                <input
                  class="sap-password"
                  required={!reuse()}
                  type={draft.reveal ? "text" : "password"}
                  autocomplete="new-password"
                  placeholder={language.t(
                    reuse() ? "settings.account.sap.passwordStored" : "settings.account.sap.enterPassword",
                  )}
                  value={draft.password}
                  onInput={(event) => setDraft("password", event.currentTarget.value)}
                />
              </label>
              <IconButton
                type="button"
                class="sap-eye"
                variant="ghost-muted"
                size="small"
                icon={<Icon name={draft.reveal ? "outline-eye-slash" : "eye"} />}
                aria-label={language.t(draft.reveal ? "settings.account.sap.hide" : "settings.account.sap.show")}
                onClick={() => setDraft("reveal", (reveal) => !reveal)}
              />
            </div>
          </fieldset>
          <Show when={!rfc}>
            <Checkbox
              appearance="compact"
              checked={draft.verifySSL}
              disabled={busy() || /^http:\/\//i.test(draft.address.trim())}
              onChange={(value) => {
                setDraft("verifySSL", value)
                check.send({ type: "reset" })
              }}
            >
              {language.t("settings.account.sap.verify")}
            </Checkbox>
          </Show>
          <div class="flex items-center gap-1.5 text-12-regular text-v2-text-text-muted">
            <Icon name="lock" size="small" />
            {language.t("settings.account.sap.encrypted")}
          </div>
          <Show when={!rfc && /^http:\/\//i.test(draft.address.trim())}>
            <span class="sap-warning">{language.t("settings.account.sap.httpWarning")}</span>
          </Show>
          <Show when={saved.hasPassword && !same() && !draft.password}>
            <span class="sap-warning">{language.t("settings.account.sap.reenter")}</span>
          </Show>
          <Show when={check.status().message}>
            {(key) => (
              <div role="status" class="sap-indicator" data-tone={check.status().tone}>
                {language.t(key())}
              </div>
            )}
          </Show>
        </form>
      </DialogBody>
      <DialogFooter>
        <Button form={form} type="submit" variant="outline" data-action="sap-test" class="mr-auto" disabled={busy()}>
          <Show when={check.status().testing}>
            <Loader />
          </Show>
          {language.t(check.status().testing ? "settings.account.sap.testing" : "settings.account.sap.test")}
        </Button>
        <Button variant="outline" onClick={() => dialog.close()}>
          {language.t("common.cancel")}
        </Button>
        <Button variant="contrast" form={form} type="submit" data-action="settings-sap-save" disabled={busy()}>
          {language.t("common.save")}
        </Button>
      </DialogFooter>
    </Dialog>
  )
}
