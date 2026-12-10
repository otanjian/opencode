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

export function SidebarAccount(props: { compact?: boolean }) {
  const account = createRsmAccount()
  const language = useLanguage()
  const command = useCommand()
  const openSettings = useSettingsDialog()
  const identity = () => account.status()?.account
  const name = () => identity()?.displayName || identity()?.username || ""

  return (
    <Show when={identity()}>
      <div class="sidebar-account" data-compact={props.compact ? "" : undefined}>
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
              <Menu.Item onSelect={account.signOut}>
                <Icon name="arrow-left" />
                {language.t("settings.account.signOut")}
              </Menu.Item>
            </Menu.Content>
          </Menu.Portal>
        </Menu>
      </div>
    </Show>
  )
}
