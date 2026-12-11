import { createMemo } from "solid-js"
import { ProgressCircle } from "@opencode/ui/progress-circle"
import { lastAssistantWithUsage } from "@opencode/client/solid"
import type { MountedSession } from "@opencode/plugin/gui"
import { catalogModel, syncCatalog } from "./catalog"

/** The context ring in the side panel's tab label; the panel itself holds the numbers. */
export function SessionContextUsage(props: { session: MountedSession }) {
  syncCatalog(() => props.session)

  const messages = createMemo(() =>
    props.session.id ? props.session.server.data.session.message.list(props.session.id) : [],
  )

  const info = createMemo(() =>
    props.session.id ? props.session.server.data.session.get(props.session.id) : undefined,
  )

  // Same step as the TUI: after the last completed compaction and before an undo boundary.
  const usage = createMemo(() => {
    const message = lastAssistantWithUsage(messages(), info()?.revert?.messageID)

    if (!message) return 0
    const model = catalogModel(props.session, message.model)?.model

    const total =
      message.tokens.input +
      message.tokens.output +
      message.tokens.reasoning +
      message.tokens.cache.read +
      message.tokens.cache.write

    return model?.limit.context ? Math.round((total / model.limit.context) * 100) : 0
  })

  return (
    <div class="flex items-center justify-center">
      <ProgressCircle appearance="compact" size={16} percentage={usage()} />
    </div>
  )
}
