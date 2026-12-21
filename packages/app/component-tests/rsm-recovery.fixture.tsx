import { createSignal } from "solid-js"
import { Match } from "effect"
import { render } from "solid-js/web"
import { PlatformProvider, type Platform } from "@/runtime/platform/platform"
import type { RsmPermission, RsmSapStatus, RsmStatus } from "@/runtime/platform/rsm"
import { LanguageProvider, UiI18nBridge } from "@/runtime/i18n/language"
import { createRsmAccount } from "@/runtime/rsm/account"
import { DialogProvider } from "@opencode/ui/context/dialog"
import { SapExtension } from "@/settings/providers/sap"
import { createCatalogSource, ResourceCatalog } from "@/agents-tools/catalog-source"

export function mountRecovery(scenario: "sap" | "failed" | "unavailable" | "loading") {
  const host = document.createElement("div")
  host.dataset.testid = "rsm-recovery"
  document.body.append(host)
  const verified: RsmPermission = { status: "verified", tenantId: "team", permissions: [], authorizationMode: "roles" }

  const status: RsmStatus = {
    enabled: true,
    origin: "https://example.test",
    phase: "signed-in",
    account: {
      userId: "member",
      username: "member",
      displayName: "Member",
      isPlatformAdmin: false,
      mustChangePassword: false,
    },
    tenants: [{ id: "team", name: "Team", code: "team" }],
    tenantId: "team",
    permission: Match.value(scenario).pipe(
      Match.when("sap", () => verified),
      Match.when("unavailable", (): RsmPermission => ({ status: "unavailable", reason: "password-change" })),
      Match.when("loading", (): RsmPermission => ({ status: "loading", tenantId: "team" })),
      Match.orElse((): RsmPermission => ({ status: "failed", tenantId: "team", failure: { code: "unverified" } })),
    ),
    modelSync: false,
    model: { status: "idle" },
    failure: null,
    remoteLogoutUnconfirmed: false,
  }

  const sap: RsmSapStatus = {
    scope: "lab",
    component: "managed",
    legacy: false,
    restartRequired: false,
    settings: {
      enabled: false,
      configured: true,
      agents: [],
    },
    servers: [
      {
        id: "abap",
        status: "stopped",
        connection: {
          gateway: "abap",
          address: "https://sap.example:44300",
          sysnr: "00",
          user: "member",
          client: "100",
          language: "EN",
          verifySSL: true,
          hasPassword: false,
        },
      },
    ],
  }

  const listeners = new Set<(value: RsmStatus) => void>()
  const [attempts, setAttempts] = createSignal<string[]>([])
  const snapshot = async () => status

  const platform: Platform = {
    platform: "web",
    openExternal() {},
    restart: async () => {},
    notify: async () => {},
    rsm: {
      agentAction: async () => ({ status: "runtime-missing" }),
      listWorkbench: async () => ({ status: "ready", agents: [], installed: [] }),
      onCatalogChanged: () => () => {},
      agentCatalog: async () => ({
        status: "ready",
        skills: { status: "ready", items: [] },
        tools: { status: "ready", items: [] },
      }),
      agentAvatar: async () => null,
      status: snapshot,
      setServer: snapshot,
      login: snapshot,
      cancelLogin: snapshot,
      selectTenant: snapshot,
      revalidate: async () => {
        status.permission = verified
        listeners.forEach((listener) => listener({ ...status }))

        return { ...status }
      },
      refreshModel: snapshot,
      logout: snapshot,
      onChanged: (listener) => {
        listeners.add(listener)

        return () => listeners.delete(listener)
      },
      sapStatus: async () => sap,
      testSapConnection: async () => "failed",
      setSapConfig: async (_scope, update) => {
        setAttempts((previous) => [...previous, update.connection?.password ?? "<omitted>"])

        if (attempts().length === 1) throw { code: "sap-invalid" }

        return {
          ...sap,
          servers: sap.servers.map((server) => ({
            ...server,
            connection: server.connection && { ...server.connection, hasPassword: true },
          })),
        }
      },
      controlSap: async () => sap,
      onSapChanged: () => () => {},
    },
  }

  function View() {
    if (scenario === "sap") {
      const account = createRsmAccount()

      return (
        <>
          <DialogProvider>
            <SapExtension account={account} />
          </DialogProvider>
          <output data-testid="password-attempts">{JSON.stringify(attempts())}</output>
        </>
      )
    }

    const source = createCatalogSource()

    return <ResourceCatalog section="skills" source={source} />
  }

  return render(
    () => (
      <PlatformProvider value={platform}>
        <LanguageProvider locale="en">
          <UiI18nBridge>
            <View />
          </UiI18nBridge>
        </LanguageProvider>
      </PlatformProvider>
    ),
    host,
  )
}
