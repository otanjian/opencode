/**
 * The enterprise account as the app reads it from the desktop main process.
 *
 * These mirror the main process contract in `packages/desktop/src/shared/ipc-rpc/rsm.ts`; the app cannot import that
 * package, and nothing here is a credential: the native session Bearer never leaves the main process.
 */
export type RsmAccount = {
  userId: string
  username: string
  displayName: string
  isPlatformAdmin: boolean
  mustChangePassword: boolean
}

export type RsmTenant = {
  id: string
  code: string
  name: string
}

export type RsmFailure = {
  code:
    | "authorization-cancelled"
    | "authorization-timeout"
    | "authorization-failed"
    | "client-unregistered"
    | "unverified"
    | "session-expired"
    | "membership-revoked"
    | "password-change-required"
    | "account-disabled"
  message?: string
}

export type RsmPermission =
  | { status: "unavailable"; reason: "no-tenant" | "no-selection" | "password-change" }
  | { status: "loading"; tenantId: string }
  | { status: "verified"; tenantId: string; permissions: readonly string[]; authorizationMode: string | null }
  | { status: "failed"; tenantId: string; failure: RsmFailure }

/** Why the managed default model could not be used. Authentication expiry signs the account out instead. */
export type RsmModelFailure = {
  code: "model-forbidden" | "model-unavailable" | "model-protocol-unsupported" | "model-invalid" | "model-network"
  message?: string
}

/** The managed default model as every window may know it: names and a phase, never the key. */
export type RsmModelStatus =
  | { status: "idle" }
  | {
      status: "loading"
      tenantId: string
      refresh: boolean
      providerName?: string
      modelName?: string
    }
  | {
      status: "ready"
      tenantId: string
      providerId: string
      providerName: string
      modelId: string
      modelName: string
      protocol: string
    }
  | {
      status: "failed"
      tenantId: string
      failure: RsmModelFailure
      providerName?: string
      modelName?: string
    }

export type RsmStatus = {
  chatSync?: {
    readonly status: "stopped" | "waiting" | "syncing" | "failed"
    readonly pending: number
    readonly lastSuccess?: number
    readonly failure?:
      | "network"
      | "limited"
      | "forbidden"
      | "unavailable"
      | "invalid"
      | "oversize"
      | "source"
      | "expired"
  }
  enabled: boolean
  /** The rsmagent origin this window talks to; the sign-in screen shows and edits it. */
  origin: string
  installed?: readonly { id: string; name: string }[]
  /** Absent while login or tenant refresh is checking installed agents. */
  launchPermissions?: readonly { id: string; status: RsmAgentResult["status"] }[]
  runtimes?: readonly { key: string; url: string; directory: string; name: string; agentId?: string }[]
  phase: "signed-out" | "authorizing" | "verifying" | "signed-in"
  account: RsmAccount | null
  tenants: readonly RsmTenant[]
  tenantId: string | null
  permission: RsmPermission | null
  /** Whether the account's managed default model is synced after sign-in. */
  modelSync: boolean
  /** The managed default model phase; carries no credential. */
  model: RsmModelStatus
  /** Why the account is not verified, or why the last verification failed. */
  failure: RsmFailure | null
  /** The user signed out, but the server did not confirm revoking the native session. */
  remoteLogoutUnconfirmed: boolean
}

export type RsmWorkbenchAgent = {
  readonly id: string
  readonly name: string
  readonly description: string
  readonly avatar: string | null
  readonly tags: readonly string[]
  readonly canChat: boolean
}

export type RsmWorkbench =
  | { status: "ready"; agents: readonly RsmWorkbenchAgent[]; installed: readonly string[] }
  | { status: "failed" | "forbidden" | "expired" }

export type RsmCatalogTool = {
  readonly id: string
  readonly name: string
  readonly description: string
  readonly explicit: boolean
}

export type RsmCatalogSkill = {
  readonly id: string
  readonly name: string
  readonly description: string
  readonly source: "public_builtin" | "shared"
  readonly state: "syncing" | "synced" | "catalog-only" | "disabled" | "failed"
}

type CatalogPage<T> = {
  readonly status: "loading" | "refreshing" | "ready" | "forbidden" | "failed" | "unavailable"
  readonly items: readonly T[]
}

export type RsmAgentCatalog =
  | { status: "ready"; skills: CatalogPage<RsmCatalogSkill>; tools: CatalogPage<RsmCatalogTool> }
  | { status: "expired" | "forbidden" | "unavailable" | "failed" }

export type RsmAgentRequest = {
  origin: string
  userId: string
  tenantId: string
  id: string
  action: "install" | "launch"
}

export type RsmAgentResult =
  | { status: "ready"; localId: string; server: string }
  | {
      status:
        | "expired"
        | "forbidden"
        | "unavailable"
        | "runtime-missing"
        | "incompatible"
        | "model-unavailable"
        | "changed"
        | "missing"
        | "failed"
    }

/** One local SAP MCP gateway the desktop supervises. */
export type RsmSapServer = {
  id: "abap" | "pyrfc"
  url: string
  status: "stopped" | "starting" | "running" | "failed" | "external"
  detail?: string
}

export type RsmSapSettings = {
  enabled: boolean
  root: string
  configured: boolean
  abapPort: number
  pyrfcPort: number
  host: string
  port: number
  sysnr: string
  client: string
  user: string
  hasPassword: boolean
  https: boolean
  insecure: boolean
  language: string
  agents: readonly string[]
}

export type RsmSapStatus = {
  settings: RsmSapSettings
  servers: readonly RsmSapServer[]
}

/** A partial update. An absent field is unchanged; `password: ""` clears the stored one. */
export type RsmSapUpdate = Partial<{
  enabled: boolean
  root: string
  abapPort: number
  pyrfcPort: number
  host: string
  port: number
  sysnr: string
  client: string
  user: string
  password: string
  https: boolean
  insecure: boolean
  language: string
  agents: string[]
}>

export type RsmPlatform = {
  agentAction(request: RsmAgentRequest): Promise<RsmAgentResult>
  listWorkbench(): Promise<RsmWorkbench>
  /** Read the current public directory. Only explicit refreshes initiate new work. */
  agentCatalog(refresh?: "skills" | "tools"): Promise<RsmAgentCatalog>
  onCatalogChanged(listener: (section: "skills" | "tools") => void): () => void
  agentAvatar(id: string): Promise<string | null>
  status(): Promise<RsmStatus>
  setServer(origin: string): Promise<RsmStatus>
  login(): Promise<RsmStatus>
  cancelLogin(): Promise<RsmStatus>
  selectTenant(tenantId: string): Promise<RsmStatus>
  revalidate(): Promise<RsmStatus>
  refreshModel(): Promise<RsmStatus>
  logout(): Promise<RsmStatus>
  /** Every snapshot the main process publishes, for every window. */
  onChanged(listener: (status: RsmStatus) => void): () => void
  sapStatus(): Promise<RsmSapStatus>
  setSapConfig(update: RsmSapUpdate): Promise<RsmSapStatus>
  restartSap(): Promise<RsmSapStatus>
  onSapChanged(listener: (status: RsmSapStatus) => void): () => void
}
