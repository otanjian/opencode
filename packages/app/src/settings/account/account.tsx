import { Button } from "@opencode/ui/button"
import { Select } from "@opencode/ui/select"
import { Component, createMemo, For, Match, Show, Switch } from "solid-js"
import { useLanguage } from "@/runtime/i18n/language"
import type { RsmPermission } from "@/runtime/platform/rsm"
import { rsmFailureKey, rsmModelFailureKey, type RsmAccountStore } from "@/runtime/rsm/account"
import { SettingsList } from "@/settings/list"
import { SettingsRow } from "@/settings/row"
import "@/settings/settings.css"
import "./account.css"
import { SettingsSap } from "./sap"

export const SettingsAccount: Component<{ account: RsmAccountStore }> = (props) => {
  const language = useLanguage()
  const status = () => props.account.status()
  const permission = createMemo(() => status()?.permission)
  const model = () => status()?.model

  const modelFailure = () => {
    const current = model()

    return current?.status === "failed" ? current.failure : undefined
  }

  const verifiedPermissions = createMemo(() => {
    const current = permission()

    return current?.status === "verified" ? current.permissions : undefined
  })

  return (
    <>
      <div class="settings-tab-header">
        <div class="settings-tab-header-row">
          <div class="flex flex-col gap-1">
            <h2 class="settings-tab-title">{language.t("settings.tab.account")}</h2>
            <span class="text-11-regular text-v2-text-text-muted">{language.t("settings.account.description")}</span>
          </div>
        </div>
      </div>
      <div class="settings-tab-body settings-tab-body--sectioned">
        <div class="settings-section">
          <SettingsList>
            <SettingsRow
              title={status()?.account?.displayName ?? language.t("settings.account.signedOut")}
              description={
                <Show
                  when={status()?.account}
                  fallback={
                    <Show when={status()?.phase !== "signed-out"}>{language.t("settings.account.verifying")}</Show>
                  }
                >
                  {(account) => (
                    <span class="settings-account-identity">
                      <span>@{account().username}</span>
                      <Show when={account().isPlatformAdmin}>
                        <span class="settings-account-tag">{language.t("settings.account.platformAdmin")}</span>
                      </Show>
                    </span>
                  )}
                </Show>
              }
            >
              <Switch>
                <Match when={status()?.phase === "signed-out"}>
                  <Button data-action="settings-rsm-sign-in" variant="contrast" onClick={props.account.signIn}>
                    {language.t("settings.account.signIn")}
                  </Button>
                </Match>
                <Match when={status()?.phase === "authorizing"}>
                  <div class="settings-account-actions">
                    <span class="settings-account-muted">{language.t("settings.account.authorizing")}</span>
                    <Button data-action="settings-rsm-cancel" variant="outline" onClick={props.account.cancel}>
                      {language.t("settings.account.cancel")}
                    </Button>
                  </div>
                </Match>
                <Match when={status()?.phase === "verifying"}>
                  <div class="settings-account-actions">
                    <span class="settings-account-muted">{language.t("settings.account.verifying")}</span>
                    <Button data-action="settings-rsm-cancel" variant="outline" onClick={props.account.cancel}>
                      {language.t("settings.account.cancel")}
                    </Button>
                  </div>
                </Match>
                <Match when={status()?.phase === "signed-in"}>
                  <div class="settings-account-actions">
                    <Button data-action="settings-rsm-revalidate" variant="outline" onClick={props.account.revalidate}>
                      {language.t("settings.account.revalidate")}
                    </Button>
                    <Button data-action="settings-rsm-sign-out" variant="ghost" onClick={props.account.signOut}>
                      {language.t("settings.account.signOut")}
                    </Button>
                  </div>
                </Match>
              </Switch>
            </SettingsRow>

            <Show when={status()?.phase === "signed-in"}>
              <Show when={status()?.chatSync}>
                {(sync) => (
                  <SettingsRow
                    title={language.t("settings.account.chatSync")}
                    description={
                      <div>
                        <div>{language.t(`settings.account.chatSync.${sync().status}`)}</div>
                        <div>
                          {language.plural("settings.account.chatSync.pending", sync().pending, {
                            count: sync().pending,
                          })}
                        </div>
                        <Show when={sync().lastSuccess}>
                          {(time) => (
                            <div>
                              {language.t("settings.account.chatSync.lastSuccess", {
                                time: new Date(time()).toLocaleString(),
                              })}
                            </div>
                          )}
                        </Show>
                        <Show when={sync().failure}>
                          {(failure) => <div>{language.t(`settings.account.chatSync.error.${failure()}`)}</div>}
                        </Show>
                      </div>
                    }
                  >
                    <Button variant="outline" onClick={props.account.revalidate} disabled={sync().status === "syncing"}>
                      {language.t("settings.account.modelRetry")}
                    </Button>
                  </SettingsRow>
                )}
              </Show>
              <SettingsRow
                title={language.t("settings.account.tenant")}
                description={language.t("settings.account.tenantDescription")}
              >
                <Show
                  when={(status()?.tenants.length ?? 0) > 1}
                  fallback={
                    <span class="settings-account-muted">
                      {status()?.tenants[0]?.name ?? language.t("settings.account.noTenant")}
                    </span>
                  }
                >
                  <Select
                    data-action="settings-rsm-tenant"
                    options={[...(status()?.tenants ?? [])]}
                    current={status()?.tenants.find((tenant) => tenant.id === status()?.tenantId)}
                    value={(tenant) => tenant.id}
                    label={(tenant) => tenant.name}
                    placement="bottom-end"
                    gutter={6}
                    onSelect={(tenant) => tenant && props.account.selectTenant(tenant.id)}
                  />
                </Show>
              </SettingsRow>

              <Show when={status()?.modelSync}>
                <SettingsRow align="start" title={language.t("settings.account.model")} description={modelText()}>
                  <div class="settings-account-actions">
                    <Button
                      data-action="settings-rsm-model-refresh"
                      variant="outline"
                      disabled={model()?.status === "loading" || permission()?.status !== "verified"}
                      onClick={props.account.refreshModel}
                    >
                      {language.t(
                        model()?.status === "failed" ? "settings.account.modelRetry" : "settings.account.modelRefresh",
                      )}
                    </Button>
                  </div>
                </SettingsRow>
              </Show>

              <SettingsRow
                align="start"
                title={language.t("settings.account.permissions")}
                description={permissionText(permission())}
              >
                <Show when={verifiedPermissions()}>
                  {(permissions) => (
                    <div class="settings-account-permissions">
                      <For each={permissions()}>
                        {(item) => <span class="settings-account-permission">{item}</span>}
                      </For>
                    </div>
                  )}
                </Show>
              </SettingsRow>
            </Show>
          </SettingsList>

          <Show when={status()?.account?.mustChangePassword}>
            <p class="settings-account-notice">{language.t("settings.account.passwordChange")}</p>
          </Show>
          <Show when={modelFailure()}>
            {(failure) => <p class="settings-account-notice">{language.t(rsmModelFailureKey(failure()))}</p>}
          </Show>
          <Show when={status()?.failure}>
            {(failure) => <p class="settings-account-notice">{language.t(rsmFailureKey(failure()))}</p>}
          </Show>
          <Show when={status()?.remoteLogoutUnconfirmed}>
            <p class="settings-account-notice">{language.t("settings.account.unconfirmedLogout")}</p>
          </Show>
        </div>

        <SettingsSap account={props.account} />
      </div>
    </>
  )

  function modelText() {
    const current = model()

    if (!current || current.status === "idle") return language.t("settings.account.modelIdle")

    if (current.status === "loading")
      return current.providerName && current.modelName
        ? language.t("settings.account.modelRefreshing", {
            provider: current.providerName,
            model: current.modelName,
          })
        : language.t("settings.account.modelLoading")

    if (current.status === "ready")
      return language.t("settings.account.modelReady", {
        provider: current.providerName,
        model: current.modelName,
      })

    return current.providerName && current.modelName
      ? language.t("settings.account.modelFailedUsingPrevious", {
          provider: current.providerName,
          model: current.modelName,
        })
      : language.t("settings.account.modelFailed")
  }

  function permissionText(current: RsmPermission | null | undefined) {
    if (!current) return language.t("settings.account.permissionsUnavailable")

    if (current.status === "loading") return language.t("settings.account.permissionsLoading")

    if (current.status === "unavailable")
      return current.reason === "password-change"
        ? language.t("settings.account.permissionsPassword")
        : language.t("settings.account.permissionsUnavailable")

    if (current.status === "failed") return language.t(rsmFailureKey(current.failure))

    if (current.authorizationMode === "all") return language.t("settings.account.permissionsAll")

    return current.permissions.length === 0
      ? language.t("settings.account.permissionsEmpty")
      : language.t("settings.account.permissionsVerified", { count: current.permissions.length })
  }
}
