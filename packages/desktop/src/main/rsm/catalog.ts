import type { RsmAgentCatalog, RsmCatalogSection, RsmCatalogSkill, RsmCatalogTool } from "../../shared/ipc-rpc/rsm"
import { CatalogPage } from "./catalog-machine"
import { readRuntimeInstance } from "./client"
import { syncSkills, syncTools, type CatalogInput } from "./shared"

/** One directory per verified login. Windows read snapshots without initiating a sync. */
export function createCatalog(
  input: Omit<CatalogInput, "instance">,
  changed: (section: RsmCatalogSection) => void,
  expired: () => void,
) {
  async function instance() {
    const result = await readRuntimeInstance(input.scope.origin, input.token, input.signal)

    if (!input.signal.aborted && result.status === "expired") expired()

    return result.status === "ready" ? result.instanceId : undefined
  }

  function page<T>(
    section: RsmCatalogSection,
    load: (source: CatalogInput, preview: (page: CatalogPage.Page<T>) => void) => Promise<CatalogPage.Result<T>>,
  ) {
    let state: CatalogPage.State<T> = { status: "idle" }
    input.signal.addEventListener(
      "abort",
      () => {
        state = CatalogPage.transition(state, { type: "dispose" })
      },
      { once: true },
    )

    function refresh(bootstrap?: Promise<string | undefined>): Promise<CatalogPage.Result<T>> {
      const active = CatalogPage.pending(state)

      if (active) return active

      const task: Promise<CatalogPage.Result<T>> = Promise.resolve()
        .then(() => {
          input.signal.throwIfAborted()

          return load({ ...input, instance: bootstrap ?? instance() }, (preview) => {
            state = CatalogPage.transition(state, { type: "preview", task, page: preview })

            if (!input.signal.aborted) changed(section)
          })
        })
        .catch((): CatalogPage.Page<T> => ({ status: "failed", items: [] }))
        .then((result) => {
          if (input.signal.aborted) return { status: "failed", items: [] } as const

          if (result.status === "expired") {
            expired()

            return result
          }

          const previous = CatalogPage.snapshot(state)
          state = CatalogPage.transition(state, { type: "finish", task, page: result })

          if (result !== previous) changed(section)

          return result
        })

      state = CatalogPage.transition(state, { type: "start", task })

      return task
    }

    return { refresh, snapshot: () => CatalogPage.snapshot(state), pending: () => CatalogPage.pending(state) }
  }

  const skills = page<RsmCatalogSkill>("skills", syncSkills)
  const tools = page<RsmCatalogTool>("tools", syncTools)

  function snapshot(): RsmAgentCatalog {
    return { status: "ready", skills: skills.snapshot(), tools: tools.snapshot() }
  }

  function both(bootstrap = instance()) {
    return [skills.refresh(bootstrap), tools.refresh(bootstrap)]
  }

  return {
    skills,
    tools,
    snapshot,
    async sync(bootstrap?: Promise<string | undefined>): Promise<RsmAgentCatalog> {
      const active = [skills.pending(), tools.pending()]
      const results = await Promise.all(active.some(Boolean) ? active : both(bootstrap))

      if (results.some((result) => result?.status === "expired")) return { status: "expired" }

      if (input.signal.aborted) return { status: "failed" }

      return snapshot()
    },
  }
}
