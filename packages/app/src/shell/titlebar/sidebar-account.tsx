import { Show } from "solid-js"
import { Avatar } from "@opencode/ui/avatar"
import { Icon } from "@opencode/ui/icon"
import { Keybind } from "@opencode/ui/keybind"
import { Menu } from "@opencode/ui/menu"
import { useLanguage } from "@/runtime/i18n/language"
import { createRsmAccount } from "@/runtime/rsm/account"
import { useSettingsDialog } from "@/settings/command"
import { useCommand } from "@/shell/commands/command"
import "./sidebar-account.css"

export function SidebarAccount() {
  const account = createRsmAccount()
  const language = useLanguage()
  const command = useCommand()
  const openSettings = useSettingsDialog()
  const identity = () => account.status()?.account
  const name = () => identity()?.displayName || identity()?.username || language.t("settings.tab.account")

  return (
    <Show when={account.visible()}>
      <div class="sidebar-account">
        <Menu placement="top-start" gutter={8} fitViewport modal={false}>
          <Menu.Trigger class="sidebar-account-trigger" aria-label={name()} title={identity()?.username}>
            <Avatar fallback={name()} aria-hidden="true" />
            <span class="sidebar-account-name">{name()}</span>
            <Icon name="chevron-grabber-vertical" class="sidebar-account-chevron" aria-hidden="true" />
          </Menu.Trigger>
          <Menu.Portal>
            <Menu.Content class="sidebar-account-menu">
              <Menu.Item onSelect={openSettings} shortcut={<Keybind keys={command.keybindParts("settings.open")} />}>
                <Icon name="settings-gear" />
                {language.t("sidebar.settings")}
              </Menu.Item>
              <Menu.Separator />
              <Show
                when={account.status()?.phase === "signed-in"}
                fallback={
                  <Menu.Item onSelect={account.signIn}>
                    <Icon name="arrow-right" />
                    {language.t("settings.account.signIn")}
                  </Menu.Item>
                }
              >
                <Menu.Item onSelect={account.signOut}>
                  <Icon name="arrow-left" />
                  {language.t("settings.account.signOut")}
                </Menu.Item>
              </Show>
            </Menu.Content>
          </Menu.Portal>
        </Menu>
      </div>
    </Show>
  )
}
