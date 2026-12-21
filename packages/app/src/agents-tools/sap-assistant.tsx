import { Loader } from "@opencode/ui/loader"
import { Button } from "@opencode/ui/button"
import { Show } from "solid-js"
import { useLanguage } from "@/runtime/i18n/language"
import type { RsmSapStatus } from "@/runtime/platform/rsm"
import type { RsmAccountStore } from "@/runtime/rsm/account"
import { configured, live, summary } from "@/runtime/rsm/sap"

function SapSummary(props: { status: RsmSapStatus }) {
  const language = useLanguage()
  const issue = () => props.status.issue ?? props.status.servers.find((item) => item.issue)?.issue

  const pending = () => props.status.servers.some((item) => live(item) && !configured(item.connection))

  return (
    <div aria-live="polite" class="flex min-w-0 flex-col gap-1">
      <span class="flex items-center gap-2">
        <Show when={props.status.operation}>
          <Loader />
        </Show>
        {language.t(`settings.account.sap.${summary(props.status)}`)}
      </span>
      <Show when={issue()}>
        {(reason) => (
          <span class="text-v2-text-text-critical">{language.t(`settings.account.sap.issue.${reason()}`)}</span>
        )}
      </Show>
      <Show when={pending()}>
        <span class="text-v2-text-text-muted">{language.t("settings.account.sap.setup")}</span>
      </Show>
      <Show when={props.status.servers.some((item) => item.status === "detected")}>
        <span class="text-v2-text-text-muted">{language.t("settings.account.sap.externalHint")}</span>
      </Show>
    </div>
  )
}

export function SapAssistant(props: { account: RsmAccountStore; installed: boolean; allowed: boolean }) {
  const language = useLanguage()
  const status = () => props.account.sap()

  return (
    <div class="flex flex-col items-start gap-2 text-[12px]">
      <Show when={props.installed} fallback={<span>{language.t("settings.account.sap.notice")}</span>}>
        <Show when={props.allowed && status()}>
          {(current) => (
            <>
              <SapSummary status={current()} />
              <Show
                when={
                  !current().operation &&
                  (current().issue || current().servers.some((item) => item.issue)) &&
                  !current().servers.some((item) => item.status === "detected")
                }
              >
                <Button
                  class="relative z-10"
                  size="small"
                  variant="outline"
                  onClick={() => void props.account.controlSap("retry")}
                >
                  {language.t("settings.account.sap.retry")}
                </Button>
              </Show>
            </>
          )}
        </Show>
      </Show>
    </div>
  )
}
