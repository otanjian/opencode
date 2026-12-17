import { createSignal } from "solid-js"
import { DialogLabRuntime } from "@/lab/dialog-runtime"
import type { Platform } from "@/runtime/platform/platform"
import type { RsmStatus } from "@/runtime/platform/rsm"
import { RsmLoginGate } from "./login-gate"

export default { title: "Enterprise sign-in gate", id: "rsm-login-gate" }

/**
 * A broker stand-in that publishes whatever comes next, so a story can show each gate state without the desktop
 * main process. Starting or cancelling moves to the state the real broker would publish next.
 */
function gatePlatform(initial: RsmStatus, next?: (status: RsmStatus) => RsmStatus): Platform {
  const listeners = new Set<(status: RsmStatus) => void>()
  const [status, setStatus] = createSignal(initial)

  const publish = (value: RsmStatus) => {
    setStatus(value)

    for (const listener of listeners) listener(value)
  }

  const respond = async () => {
    const value = next ? next(status()) : status()
    publish(value)

    return value
  }

  const sapSnapshot = async () => ({
    settings: {
      enabled: false,
      root: "",
      configured: false,
      abapPort: 8110,
      pyrfcPort: 8200,
      host: "",
      port: 44300,
      sysnr: "00",
      client: "",
      user: "",
      hasPassword: false,
      https: true,
      insecure: false,
      language: "EN",
      agents: [],
    },
    servers: [],
  })

  return {
    platform: "web",
    openExternal() {},
    restart: async () => {},
    notify: async () => {},
    rsm: {
      agentAction: async () => ({ status: "runtime-missing" }),
      listWorkbench: async () => ({ status: "ready", agents: [], installed: [] }),
      onCatalogChanged: () => () => undefined,
      agentCatalog: async () => ({
        status: "ready",
        skills: { status: "ready", items: [] },
        tools: { status: "ready", items: [] },
      }),
      agentAvatar: async () => null,
      status: async () => status(),
      setServer: respond,
      login: respond,
      cancelLogin: respond,
      selectTenant: respond,
      revalidate: respond,
      refreshModel: respond,
      logout: respond,
      onChanged: (listener) => {
        listeners.add(listener)

        return () => {
          listeners.delete(listener)
        }
      },
      sapStatus: sapSnapshot,
      setSapConfig: sapSnapshot,
      restartSap: sapSnapshot,
      onSapChanged: () => () => undefined,
    },
  }
}

const account = {
  userId: "user-1",
  username: "member",
  displayName: "Member One",
  isPlatformAdmin: false,
  mustChangePassword: false,
}

const tenantA = { id: "tenant-a", code: "a", name: "Tenant A" }

const tenantB = { id: "tenant-b", code: "b", name: "Tenant B" }

const signedOut: RsmStatus = {
  enabled: true,
  origin: "https://rd.rsmxm.example",
  phase: "signed-out",
  account: null,
  tenants: [],
  tenantId: null,
  permission: null,
  modelSync: true,
  model: { status: "idle" },
  failure: null,
  remoteLogoutUnconfirmed: false,
}

function Gate(props: { platform: Platform }) {
  return (
    <DialogLabRuntime platform={props.platform}>
      <RsmLoginGate />
    </DialogLabRuntime>
  )
}

/** The gate the app opens with: the origin is editable and sign-in has not started. */
export const SignedOut = {
  render: () => <Gate platform={gatePlatform(signedOut, () => ({ ...signedOut, phase: "authorizing" }))} />,
}

/** The browser round trip is open; the screen reports it and offers the cancel. */
export const WaitingForBrowser = {
  render: () => <Gate platform={gatePlatform({ ...signedOut, phase: "authorizing" })} />,
}

/** Several organizations: the workspace waits for the choice. */
export const ChoosingTenant = {
  render: () => (
    <Gate
      platform={gatePlatform({
        ...signedOut,
        phase: "signed-in",
        account,
        tenants: [tenantA, tenantB],
        tenantId: null,
        permission: { status: "unavailable", reason: "no-selection" },
      })}
    />
  ),
}

/** The attempt failed; the address stays editable and the reason is shown. */
export const Refused = {
  render: () => (
    <Gate
      platform={gatePlatform({
        ...signedOut,
        failure: { code: "authorization-timeout" },
      })}
    />
  ),
}
