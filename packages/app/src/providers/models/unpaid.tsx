import { DialogBody, DialogHeader, DialogTitle, Dialog } from "@opencode/ui/dialog"
import { MenuScroll } from "@opencode/ui/menu-scroll"
import { ProviderModelIcon } from "@/providers/models/provider-group"
import { useDialog } from "@opencode/ui/context/dialog"
import { useTheme } from "@opencode/ui/theme"
import { onCleanup, onMount, type Component, For } from "solid-js"
import { useLocal } from "@/providers/models/selection"
import { useIntegrations } from "@/providers/catalog/integrations"
import { decode64 } from "@/runtime/persistence/base64"
import { useLanguage } from "@/runtime/i18n/language"

// RDAI offers no free models, so this dialog only offers the providers that can supply models of the user's own.
const featuredProviders = ["openai", "anthropic", "google", "github-copilot"]

export const DialogSelectModelUnpaid: Component = () => {
  const local = useLocal()
  const dialog = useDialog()
  const theme = useTheme()
  const directory = () => decode64(local.slug())
  const integrations = useIntegrations(directory)
  const language = useLanguage()

  const openProviders = (provider?: string) => {
    void import("@/providers/connect/dialog").then((x) => {
      const controller = x.useProviderConnectController()
      controller.select(provider)
      void dialog.show(() => (
        <x.DialogConnectProvider controller={controller} directory={directory()} selection={local.model} />
      ))
    })
  }

  // Focus starts on the dialog itself, outside the list, so listen at the
  // document level while the dialog is mounted instead of on the list container.
  let listEl: HTMLDivElement | undefined
  onMount(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return

      if (!listEl) return
      const buttons = Array.from(listEl.querySelectorAll<HTMLButtonElement>("button"))

      if (buttons.length === 0) return
      const index = buttons.findIndex((button) => button === document.activeElement)

      const next =
        index < 0 ? (e.key === "ArrowDown" ? 0 : buttons.length - 1) : index + (e.key === "ArrowDown" ? 1 : -1)

      buttons[(next + buttons.length) % buttons.length]?.focus()
      e.preventDefault()
    }

    document.addEventListener("keydown", handleKeyDown)
    onCleanup(() => document.removeEventListener("keydown", handleKeyDown))
  })

  return (
    <Dialog
      size="large"
      fit
      class="[font-family:var(--v2-font-family-sans)] [&_[data-slot=dialog-header]]:!px-5 [&_[data-slot=dialog-header]]:!pb-1 [&_[data-slot=dialog-header-title]]:!text-[15px] [&_[data-slot=dialog-header-title]]:!tracking-[-0.13px]"
    >
      <DialogHeader closeLabel={language.t("common.close")}>
        <DialogTitle>{language.t("dialog.model.select.title")}</DialogTitle>
      </DialogHeader>
      <DialogBody class="min-h-0 gap-0">
        <MenuScroll viewportClass="px-2 pb-2">
          <div ref={listEl} class="flex min-h-0 flex-col">
            <div class="flex w-full flex-col">
              <div
                class="flex w-full flex-col items-start rounded-lg p-2.5 pt-2 shadow-[inset_0_0_0_0.5px_var(--v2-border-border-muted)]"
                classList={{
                  "bg-v2-background-bg-layer-02": theme.mode() !== "dark",
                  "bg-v2-background-bg-layer-01": theme.mode() === "dark",
                }}
              >
                <div class="flex h-8 w-full select-none items-center px-0.5 pb-2">
                  <div class="flex h-5 items-center text-[13px] font-[440] leading-5 tracking-[-0.04px] text-v2-text-text-muted [font-family:var(--v2-font-family-sans)] [font-variant-numeric:tabular-nums] [font-variation-settings:'slnt'_0]">
                    {language.t("dialog.model.unpaid.addMore.title")}
                  </div>
                </div>
                <div class="grid w-full grid-cols-1 gap-y-1.5 gap-x-2 sm:grid-cols-2">
                  <For
                    each={integrations
                      .list()
                      .filter((provider) => featuredProviders.includes(provider.id))
                      .sort((a, b) => featuredProviders.indexOf(a.id) - featuredProviders.indexOf(b.id))}
                  >
                    {(provider) => (
                      <button
                        type="button"
                        data-provider-id={provider.id}
                        class="flex min-h-11 w-full scroll-my-3.5 flex-row items-start gap-2 rounded-md bg-v2-background-bg-base px-3 py-2.5 text-left text-[13px] font-[530] leading-5 tracking-[-0.04px] text-v2-text-text-base [font-family:var(--v2-font-family-sans)] [font-variation-settings:'slnt'_0] hover:bg-v2-background-bg-layer-01"
                        classList={{
                          "border-[0.5px] border-transparent shadow-[var(--v2-elevation-raised)]":
                            theme.mode() !== "dark",
                          "shadow-[inset_0_0_0_0.5px_var(--v2-border-border-strong)]": theme.mode() === "dark",
                        }}
                        onClick={() => openProviders(provider.id)}
                      >
                        <ProviderModelIcon
                          provider={{ id: provider.id, name: provider.name }}
                          class="mt-0.5 shrink-0 text-v2-icon-icon-base"
                        />
                        <span class="truncate">{provider.name}</span>
                      </button>
                    )}
                  </For>
                  <button
                    type="button"
                    class="col-span-full flex h-8 w-full scroll-my-3.5 items-center justify-start rounded-md px-3 text-left text-[13px] font-[440] leading-5 tracking-[-0.04px] text-v2-text-text-muted [font-family:var(--v2-font-family-sans)] [font-variation-settings:'slnt'_0] hover:bg-v2-overlay-simple-overlay-hover focus-visible:-outline-offset-2"
                    onClick={() => openProviders()}
                  >
                    {language.t("dialog.model.unpaid.viewMoreProviders")}
                  </button>
                </div>
              </div>
            </div>
          </div>
        </MenuScroll>
      </DialogBody>
    </Dialog>
  )
}
