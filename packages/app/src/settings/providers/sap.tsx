import { Button } from "@opencode/ui/button"
import { Icon } from "@opencode/ui/icon"
import { Loader } from "@opencode/ui/loader"
import { Menu } from "@opencode/ui/menu"
import { createSignal, createUniqueId, Index, Show } from "solid-js"
import { useLanguage } from "@/runtime/i18n/language"
import type { RsmSapStatus } from "@/runtime/platform/rsm"
import type { RsmAccountStore } from "@/runtime/rsm/account"
import { live, summary } from "@/runtime/rsm/sap"
import { SapCard, SapIcon } from "./sap-connection"
import "./sap.css"

export function SapExtension(props: { account: RsmAccountStore }) {
  return (
    <Show when={props.account.sap()?.scope} keyed>
      {(scope) => (
        <Show when={props.account.sap()}>
          {(status) => <SapSettings account={props.account} status={status()} scope={scope} />}
        </Show>
      )}
    </Show>
  )
}

function SapSettings(props: { account: RsmAccountStore; status: RsmSapStatus; scope: string }) {
  const language = useLanguage()
  const panel = createUniqueId()
  const [open, setOpen] = createSignal(false)
  const busy = () => props.account.sapBusy() || !!props.status.operation
  const installed = () => props.status.settings.configured
  const running = () => props.status.servers.some(live)
  const issue = () => props.status.issue ?? props.status.servers.find((server) => server.issue)?.issue

  const state = () => {
    const value = summary(props.status)

    return value === "idle" && issue() ? "failed" : value
  }

  const action = () => (!installed() ? "install" : running() ? "stop" : "start")

  return (
    <section class="sap-extension" aria-label={language.t("settings.account.sap.title")}>
      <div class="sap-row">
        <div class="flex flex-wrap items-center gap-x-3 gap-y-1">
          <div class="flex items-center gap-3">
            <SapIcon />
            <h3 class="sap-title">{language.t("settings.account.sap.title")}</h3>
          </div>
          <span role="status" class="sap-indicator" data-tone={state()}>
            <Show when={props.status.operation}>
              <Loader />
            </Show>
            {language.t(`settings.account.sap.row.${state()}`)}
          </span>
        </div>
        <div class="flex items-center gap-2.5">
          <Show when={installed()}>
            <Button
              variant="neutral"
              aria-expanded={open()}
              aria-controls={panel}
              onClick={() => setOpen((value) => !value)}
            >
              {language.t("settings.providers.tag.config")}
              <Icon name="chevron-down" classList={{ "rotate-180": open() }} />
            </Button>
          </Show>
          <Button variant="contrast" disabled={busy()} onClick={() => void props.account.controlSap(action())}>
            {language.t(
              action() === "install"
                ? "agentsTools.catalog.install"
                : running()
                  ? "settings.account.sap.stop"
                  : "settings.account.sap.start",
            )}
          </Button>
        </div>
      </div>
      <Show when={issue()}>
        {(key) => (
          <p class="sap-error" role="alert">
            {language.t(`settings.account.sap.issue.${key()}`)}
          </p>
        )}
      </Show>
      <Show when={props.account.sapError()}>
        {(key) => (
          <p class="sap-error" role="alert">
            {language.t(key())}
          </p>
        )}
      </Show>
      <Show when={props.status.servers.some((item) => item.status === "detected")}>
        <p class="sap-warning">{language.t("settings.account.sap.externalHint")}</p>
      </Show>
      <Show when={props.status.restartRequired}>
        <div class="mt-3 flex items-center gap-3" role="status">
          {language.t("settings.account.sap.restartNeeded")}
          <Button variant="outline" disabled={busy()} onClick={() => void props.account.controlSap("restart")}>
            {language.t("settings.account.sap.restart")}
          </Button>
        </div>
      </Show>
      <Show when={installed() && open()}>
        <div id={panel}>
          <div class="my-3 flex items-center justify-between">
            <h3 class="text-14-medium text-v2-text-text-base">{language.t("settings.account.sap.connection")}</h3>
            <SapOptions account={props.account} status={props.status} busy={busy()} onRemove={() => setOpen(false)} />
          </div>
          <div class="sap-cards">
            <Index each={props.status.servers}>
              {(server) => (
                <Show when={server().connection}>
                  {(connection) => (
                    <SapCard
                      account={props.account}
                      scope={props.scope}
                      server={server()}
                      connection={connection()}
                      busy={busy()}
                    />
                  )}
                </Show>
              )}
            </Index>
          </div>
        </div>
      </Show>
    </section>
  )
}

function SapOptions(props: { account: RsmAccountStore; status: RsmSapStatus; busy: boolean; onRemove: () => void }) {
  const language = useLanguage()
  const [confirm, setConfirm] = createSignal(false)

  return (
    <Show
      when={!confirm()}
      fallback={
        <div class="flex flex-wrap items-center justify-end gap-2 text-12-regular" role="alert">
          {language.t("settings.account.sap.confirm")}
          <Button variant="outline" disabled={props.busy} onClick={() => setConfirm(false)}>
            {language.t("common.cancel")}
          </Button>
          <Button
            variant="danger"
            disabled={props.busy}
            onClick={() => {
              void props.account.controlSap("uninstall")
              props.onRemove()
            }}
          >
            {language.t("settings.account.sap.uninstall")}
          </Button>
        </div>
      }
    >
      <Menu placement="bottom-end" gutter={4}>
        <Menu.Trigger
          as={Button}
          size="small"
          variant="ghost-muted"
          aria-label={language.t("common.moreOptions")}
          disabled={props.busy}
        >
          <Icon name="outline-dots" />
        </Menu.Trigger>
        <Menu.Portal>
          <Menu.Content>
            <Show when={props.status.legacy}>
              <Menu.Item onSelect={() => void props.account.controlSap("import")}>
                {language.t("settings.account.sap.import")}
              </Menu.Item>
            </Show>
            <Menu.CheckboxItem
              checked={props.status.settings.enabled}
              closeOnSelect
              onChange={(enabled) => void props.account.saveSap({ enabled })}
            >
              {language.t("settings.account.sap.enabled")}
            </Menu.CheckboxItem>
            <Show when={props.status.component === "managed" && !props.status.servers.some(live)}>
              <Menu.Item onSelect={() => void props.account.controlSap("update")}>
                {language.t("settings.account.sap.update")}
              </Menu.Item>
            </Show>
            <Menu.Item onSelect={() => setConfirm(true)}>{language.t("settings.account.sap.uninstall")}</Menu.Item>
          </Menu.Content>
        </Menu.Portal>
      </Menu>
    </Show>
  )
}
