import type { UsageLimitsInfo } from "@opencode/client/promise"
import { createMemoryHistory, MemoryRouter, Route } from "@solidjs/router"
import { createLabFetch, DialogLabRuntime, LAB_LOCKED_SERVER, LAB_SERVER } from "@/lab/dialog-runtime"
import type { Platform } from "@/runtime/platform/platform"
import type { RsmSapStatus, RsmStatus } from "@/runtime/platform/rsm"
import { ServerConnection } from "@/runtime/server/registry"
import { SettingsScreen } from "@/settings/shell"
import { SettingsSurfaceProvider, type SettingsRootTab } from "@/settings/surface"
import { LayoutProvider } from "@/shell/state/layout"

// A Go subscription signed in to OpenCode Go, its windows resetting in 2 hours, 4 days and 18 days.
const goIntegration = {
  id: "opencode-go",
  name: "OpenCode Go",
  methods: [{ type: "oauth" as const, id: "go", label: "Sign in with OpenCode" }],
  connections: [{ type: "credential" as const, id: "cred_go", method: "oauth" as const, label: "Personal" }],
}

const goUsage = (percents: [number, number, number], limited = false): UsageLimitsInfo => {
  const now = Date.now()

  const window = (percent: number, hours: number) => ({
    percent,
    limited: limited && percent >= 100,
    resetsAt: now + hours * 3_600_000,
  })

  return {
    workspace: { id: "wrk_lab", name: "Personal", usageURL: "https://opencode.ai/workspace/wrk_lab/usage" },
    go: { rolling: window(percents[0], 2), weekly: window(percents[1], 96), monthly: window(percents[2], 432) },
    budgets: [],
  }
}

function SettingsLab(props: {
  tab: SettingsRootTab
  subtab?: string
  locked?: boolean
  usage?: UsageLimitsInfo
  platform?: Platform
}) {
  const history = createMemoryHistory()

  const query = new URLSearchParams({ tab: props.tab })

  if (props.subtab) query.set("subtab", props.subtab)

  if (props.locked) query.set("server", ServerConnection.key(LAB_LOCKED_SERVER))
  history.set({ value: `/settings?${query}`, replace: true, scroll: false })

  return (
    <DialogLabRuntime
      platform={props.platform}
      servers={props.locked ? [LAB_SERVER, LAB_LOCKED_SERVER] : undefined}
      integrations={props.usage ? [goIntegration] : undefined}
      usageLimits={props.usage}
    >
      <div class="h-full min-h-[640px] w-full overflow-hidden bg-v2-background-bg-base">
        <MemoryRouter
          history={history}
          root={(rootProps) => (
            <LayoutProvider open={() => undefined}>
              <SettingsSurfaceProvider>{rootProps.children}</SettingsSurfaceProvider>
            </LayoutProvider>
          )}
        >
          <Route path="*all" component={SettingsScreen} />
        </MemoryRouter>
      </div>
    </DialogLabRuntime>
  )
}

export default {
  title: "App/Dialogs/Settings",
  id: "app-dialog-settings",
  parameters: {
    layout: "fullscreen",
  },
}

export const Preferences = {
  render: () => <SettingsLab tab="general" />,
}

export const Providers = {
  render: () => <SettingsLab tab="providers" />,
}

export const Models = {
  render: () => <SettingsLab tab="models" />,
}

export const Plugins = {
  render: () => <SettingsLab tab="extensions" subtab="plugins" />,
}

export const UnavailableServer = { render: () => <SettingsLab tab="providers" locked /> }

/** The Go allowance on the connected OpenCode Go row. */
export const ProvidersGoUsage = {
  render: () => <SettingsLab tab="providers" usage={goUsage([35, 62, 41])} />,
}

export const ProvidersGoLimited = {
  render: () => <SettingsLab tab="providers" usage={goUsage([100, 78, 52], true)} />,
}

/** A Go connection whose workspace reports no allowance leaves the row unchanged. */
export const ProvidersGoNoAllowance = {
  render: () => <SettingsLab tab="providers" usage={{ ...goUsage([35, 62, 41]), go: undefined }} />,
}

const tenantA = { id: "tenant-a", code: "a", name: "Rongda" }

const tenantB = { id: "tenant-b", code: "b", name: "Rongda Beta" }

const memberAccount = {
  userId: "user-1",
  username: "member",
  displayName: "Member One",
  isPlatformAdmin: false,
  mustChangePassword: false,
}

/** The enterprise account as a lab Platform, so the account page renders without the desktop main process. */
const sapSnapshot = (): RsmSapStatus => ({
  scope: "lab",
  component: "none",
  legacy: false,
  restartRequired: false,
  settings: {
    enabled: false,
    configured: false,
    agents: ["sap-assistant"],
  },
  servers: (["abap", "pyrfc"] as const).map((id) => ({
    id,
    status: "stopped",
    connection: {
      gateway: id,
      address: "",
      sysnr: "00",
      user: "",
      client: "",
      language: "EN",
      verifySSL: true,
      hasPassword: false,
    },
  })),
})

function accountPlatform(status: RsmStatus): Platform {
  const respond = async () => status
  let sap = sapSnapshot()

  return {
    platform: "web",
    fetch: createLabFetch(),
    openExternal: () => undefined,
    restart: async () => undefined,
    notify: async () => undefined,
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
      status: respond,
      setServer: respond,
      login: respond,
      cancelLogin: respond,
      selectTenant: respond,
      revalidate: respond,
      refreshModel: respond,
      logout: respond,
      onChanged: () => () => undefined,
      sapStatus: async () => sap,
      testSapConnection: async (_scope, input) => (input.password === "wrong" ? "failed" : "adt"),
      setSapConfig: async (_scope, update) => {
        const input = update.connection
        sap = {
          ...sap,
          settings: { ...sap.settings, enabled: update.enabled ?? sap.settings.enabled },
          restartRequired: sap.restartRequired || (!!input && sap.servers.some((item) => item.status === "running")),
          servers: sap.servers.map((item) => {
            if (!input || item.id !== input.gateway) return item
            const { password, ...fields } = input

            return { ...item, connection: { ...fields, hasPassword: !!password || !!item.connection?.hasPassword } }
          }),
        }

        return sap
      },
      controlSap: async (_scope, action) => {
        const installed = action !== "uninstall"
        sap = {
          ...sap,
          component: installed ? "managed" : "none",
          settings: { ...sap.settings, configured: installed },
          restartRequired: false,
          servers: sap.servers.map((item) => ({
            ...item,
            status: action === "start" || action === "restart" ? "running" : "stopped",
          })),
        }

        return sap
      },
      onSapChanged: () => () => undefined,
    },
  }
}

export const SapExtensions = {
  render: () => <SettingsLab tab="extensions" subtab="mcps" platform={accountPlatform(accountStatus({}))} />,
}

const accountStatus = (overrides: Partial<RsmStatus>): RsmStatus => ({
  enabled: true,
  origin: "https://rd.rsmxm.example",
  phase: "signed-in",
  account: memberAccount,
  tenants: [tenantA],
  tenantId: tenantA.id,
  permission: { status: "verified", tenantId: tenantA.id, permissions: ["project.read"], authorizationMode: "roles" },
  modelSync: false,
  model: { status: "idle" },
  failure: null,
  remoteLogoutUnconfirmed: false,
  ...overrides,
})

/** Nothing verified yet: the entry offers the system-browser sign-in. */
export const EnterpriseAccountSignedOut = {
  render: () => (
    <SettingsLab
      tab="account"
      platform={accountPlatform(
        accountStatus({ phase: "signed-out", account: null, tenants: [], tenantId: null, permission: null }),
      )}
    />
  ),
}

/** A member of two tenants, with two role permission items in the selected one. */
export const EnterpriseAccountMember = {
  render: () => (
    <SettingsLab
      tab="account"
      platform={accountPlatform(
        accountStatus({
          tenants: [tenantA, tenantB],
          enabled: false,
          chatSync: { status: "failed", pending: 2, lastSuccess: 1700000000000, failure: "oversize" },
          permission: {
            status: "verified",
            tenantId: tenantA.id,
            permissions: ["project.read", "session.write"],
            authorizationMode: "roles",
          },
        }),
      )}
    />
  ),
}

/** A platform administrator whose tenant returns 0 role permission items. */
export const EnterpriseAccountAdmin = {
  render: () => (
    <SettingsLab
      tab="account"
      platform={accountPlatform(
        accountStatus({
          account: { ...memberAccount, username: "admin", displayName: "Admin One", isPlatformAdmin: true },
          permission: { status: "verified", tenantId: tenantA.id, permissions: [], authorizationMode: "all" },
        }),
      )}
    />
  ),
}

/** The verified tenant is waiting for its first managed model snapshot. */
export const EnterpriseAccountModelLoading = {
  render: () => (
    <SettingsLab
      tab="account"
      platform={accountPlatform(
        accountStatus({
          modelSync: true,
          model: { status: "loading", tenantId: tenantA.id, refresh: false },
        }),
      )}
    />
  ),
}

/** The managed model is active and can be refreshed without exposing its key. */
export const EnterpriseAccountModelReady = {
  render: () => (
    <SettingsLab
      tab="account"
      platform={accountPlatform(
        accountStatus({
          modelSync: true,
          model: {
            status: "ready",
            tenantId: tenantA.id,
            providerId: "deepseek",
            providerName: "Synthetic DeepSeek",
            modelId: "deepseek-chat",
            modelName: "Synthetic DeepSeek Chat",
            protocol: "deepseek",
          },
        }),
      )}
    />
  ),
}

/** A refused distribution keeps the account signed in and offers a retry. */
export const EnterpriseAccountModelFailed = {
  render: () => (
    <SettingsLab
      tab="account"
      platform={accountPlatform(
        accountStatus({
          modelSync: true,
          model: { status: "failed", tenantId: tenantA.id, failure: { code: "model-forbidden" } },
        }),
      )}
    />
  ),
}

/** A password change blocks the tenant permission read. */
export const EnterpriseAccountRestricted = {
  render: () => (
    <SettingsLab
      tab="account"
      platform={accountPlatform(
        accountStatus({
          account: { ...memberAccount, mustChangePassword: true },
          tenantId: null,
          permission: { status: "unavailable", reason: "password-change" },
        }),
      )}
    />
  ),
}
