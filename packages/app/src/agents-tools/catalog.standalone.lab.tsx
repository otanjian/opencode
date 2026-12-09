import { createSignal } from "solid-js"
import { DialogLabRuntime } from "@/lab/dialog-runtime"
import type { Platform } from "@/runtime/platform/platform"
import type { RsmStatus, RsmWorkbench } from "@/runtime/platform/rsm"
import { AgentCatalog } from "./catalog"

export default { title: "Agent directory", id: "agent-directory" }

function TeamCatalog() {
  const teams = ["North", "South"].map((name) => ({ id: name, name, code: name }))
  let team = teams[0]!
  let notify = (_value: RsmStatus) => {}

  const status = (): RsmStatus => ({
    origin: "https://workbench.example",
    enabled: true,
    phase: "signed-in",
    tenants: teams,
    tenantId: team.id,
    permission: { status: "verified", tenantId: team.id, permissions: [], authorizationMode: null },
    account: {
      userId: "one",
      username: "member",
      displayName: "Member",
      isPlatformAdmin: false,
      mustChangePassword: false,
    },
    failure: null,
    remoteLogoutUnconfirmed: false,
  })

  const snapshot = async () => status()

  const installed = new Set<string>()
  const [opened, setOpened] = createSignal<string[]>([])
  const attempts = new Set<string>()

  const platform: Platform = {
    platform: "web",
    openExternal() {},
    restart: async () => {},
    notify: async () => {},
    rsm: {
      status: snapshot,
      agentAction: async ({ id, action }) => {
        if (id === "Planner" && !attempts.has(id)) {
          attempts.add(id)

          return { status: "unavailable" }
        }

        if (action === "install") installed.add(id)

        return installed.has(id) ? { status: "ready", localId: "native-" + id, server: "lab" } : { status: "missing" }
      },
      agentAvatar: async () => null,
      setServer: snapshot,
      login: snapshot,
      logout: snapshot,
      cancelLogin: snapshot,
      revalidate: snapshot,
      selectTenant: snapshot,
      onChanged(listener) {
        notify = listener

        return () => {
          notify = () => {}
        }
      },
      listWorkbench: async (): Promise<RsmWorkbench> => ({
        status: "ready",
        installed: [...installed],
        agents:
          team === teams[0]
            ? ["Auditor", "Planner"].map((name) => ({
                id: name,
                name,
                description: "",
                avatar: null,
                tags: [],
              }))
            : [],
      }),
    },
  }

  return (
    <DialogLabRuntime platform={platform}>
      <button
        onClick={() => {
          team = teams[1]!
          notify(status())
        }}
      >
        Switch team
      </button>
      <AgentCatalog
        openDraft={async (binding) => {
          setOpened((list) => [...list, binding.localId])

          return true
        }}
      />
      <output>{opened().join(",")}</output>
    </DialogLabRuntime>
  )
}

export const Teams = { render: () => <TeamCatalog /> }
