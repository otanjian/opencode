import { RsmToolResult, type RsmToolCall, type RsmToolReply } from "@opencode/schema/rsm-runtime"
import { RsmModel } from "@opencode/schema/rsm-model"
import { RsmSync } from "@opencode/schema/rsm-sync"
import { createHash, randomBytes } from "node:crypto"
import { Option, Schema } from "effect"
import type {
  RsmAgentRequest,
  RsmAgentResult,
  RsmAccount,
  RsmFailure,
  RsmModelFailure,
  RsmTenant,
} from "../../shared/ipc-rpc/rsm"
import type { AgentAccess } from "./agent-access"
import { RsmWorkbenchAgent, type RsmWorkbench } from "../../shared/ipc-rpc/rsm"

/**
 * The rsmagent account contract, as this client consumes it.
 *
 * Only the fields below are read; a response that does not carry them is not treated as an empty account or an empty
 * permission list, because the UI must be able to tell "verified, nothing here" apart from "could not verify".
 */
const AccountResponse = Schema.Struct({
  status: Schema.Literal("success"),
  user: Schema.Struct({
    id: Schema.String,
    username: Schema.String,
    display_name: Schema.String,
    is_platform_admin: Schema.optionalKey(Schema.Boolean),
  }),
  must_change_password: Schema.optionalKey(Schema.Boolean),
  tenants: Schema.Array(
    Schema.Struct({
      id: Schema.String,
      code: Schema.String,
      name: Schema.String,
    }),
  ),
})

const ContextResponse = Schema.Struct({
  status: Schema.Literal("success"),
  effective_permissions: Schema.Array(Schema.String),
  authorization_mode: Schema.optionalKey(Schema.String),
})

const TokenResponse = Schema.Struct({
  status: Schema.Literal("success"),
  token: Schema.String,
})

const ErrorResponse = Schema.Struct({
  status: Schema.Literal("error"),
  code: Schema.optionalKey(Schema.String),
  message: Schema.optionalKey(Schema.String),
})

const decodeAccount = Schema.decodeUnknownOption(AccountResponse)

const decodeContext = Schema.decodeUnknownOption(ContextResponse)

const decodeToken = Schema.decodeUnknownOption(TokenResponse)

const decodeError = Schema.decodeUnknownOption(ErrorResponse)

const decodeWorkbench = Schema.decodeUnknownOption(
  Schema.Struct({
    status: Schema.Literal("success"),
    tenant_id: Schema.String,
    agents: Schema.Array(
      RsmWorkbenchAgent.mapFields((fields) => ({
        ...fields,
        canChat: Schema.optionalKey(Schema.Boolean),
        // Only the workbench projection carries this flag. The management snapshot is a different response.
        can_chat: Schema.Boolean,
      })),
    ),
  }),
)

type WorkbenchDirectory =
  | Exclude<RsmWorkbench, { status: "ready" }>
  | Omit<Extract<RsmWorkbench, { status: "ready" }>, "installed">

export async function readWorkbench(origin: string, token: string, tenant: string): Promise<WorkbenchDirectory> {
  const reply = await requestOrFailure(origin, "/api/agents?view=workbench", { method: "GET", token, tenant })

  if (!reply.ok) return { status: "failed" }

  if (reply.value.status === 401) return { status: "expired" }

  if (reply.value.status === 403) return { status: "forbidden" }

  if (reply.value.status !== 200) return { status: "failed" }

  const data = decode(reply.value, decodeWorkbench)

  if (!data || data.tenant_id !== tenant) return { status: "failed" }

  return {
    status: "ready",
    agents: data.agents.map((agent) => ({
      id: agent.id,
      name: agent.name,
      description: agent.description,
      avatar: agent.avatar,
      tags: agent.tags,
      canChat: agent.can_chat,
    })),
  }
}

const decodeBootstrap = Schema.decodeUnknownOption(
  Schema.Struct({
    status: Schema.Literal("success"),
    data: Schema.Struct({ protocol_version: Schema.Literal(1), instance_id: Schema.NonEmptyString }),
  }),
)

export const RuntimeManifest = Schema.Struct({
  protocol_version: Schema.Literal(1),
  instance_id: Schema.NonEmptyString,
  tenant_id: Schema.NonEmptyString,
  agent_id: Schema.NonEmptyString,
  manifest_revision: Schema.NonEmptyString,
  name: Schema.String,
  description: Schema.String,
  instructions: Schema.String,
  model_preference: Schema.NullOr(
    Schema.Struct({ provider: Schema.optionalKey(Schema.String), model: Schema.optionalKey(Schema.String) }),
  ),
  desktop_plugins: Schema.optionalKey(Schema.Array(Schema.NonEmptyString)),
  tools: Schema.Array(
    Schema.Struct({
      tool_id: Schema.NonEmptyString,
      required: Schema.Boolean,
      execution: Schema.String,
      compatibility: Schema.String,
      mcp_server: Schema.optionalKey(Schema.Struct({ id: Schema.NonEmptyString, name: Schema.String })),
      name: Schema.optionalKey(Schema.String),
      description: Schema.optionalKey(Schema.String),
      input_schema: Schema.optionalKey(Schema.Record(Schema.String, Schema.Unknown)),
      output_schema: Schema.optionalKey(Schema.Record(Schema.String, Schema.Unknown)),
    }),
  ),
  skills: Schema.Array(
    Schema.Struct({
      resource_id: Schema.NonEmptyString,
      authorization_source: Schema.optionalKey(Schema.String),
      name: Schema.String,
      description: Schema.String,
      digest: Schema.NonEmptyString,
      entrypoint: Schema.NonEmptyString,
      required: Schema.Boolean,
      platform: Schema.String,
      resources: Schema.Array(
        Schema.Struct({ relative_path: Schema.NonEmptyString, size: Schema.Int, digest: Schema.NonEmptyString }),
      ),
      dependencies: Schema.Array(Schema.String),
      missing_dependencies: Schema.Array(Schema.String),
    }),
  ),
  requirements: Schema.Struct({
    tools_enumerated: Schema.Boolean,
    withheld_skills: Schema.Array(Schema.String),
    invalid_skills: Schema.Array(Schema.Struct({ resource_id: Schema.String, code: Schema.String })),
  }),
  compatibility: Schema.Struct({
    executable: Schema.Boolean,
    reason: Schema.String,
    unsupported: Schema.Array(Schema.String),
  }),
})

export type RuntimeManifest = typeof RuntimeManifest.Type

const decodeToolResult = Schema.decodeUnknownOption(
  Schema.Struct({
    status: Schema.Literal("success"),
    data: Schema.Struct({
      agent_id: Schema.String,
      manifest_revision: Schema.String,
      tool_id: Schema.String,
      call_id: Schema.String,
      result: RsmToolResult,
    }),
  }),
)

export async function callServerTool(
  input: RsmAgentRequest,
  token: string,
  manifest: RuntimeManifest,
  call: RsmToolCall,
  signal: AbortSignal,
): Promise<RsmToolReply> {
  const reply = await requestOrFailure(
    input.origin,
    "/api/experimental/desktop-tools/call",
    {
      method: "POST",
      token,
      tenant: input.tenantId,
      cache: "no-store",
      body: {
        agent_id: input.id,
        manifest_revision: manifest.manifest_revision,
        skills: manifest.skills.map((skill) => ({ resource_id: skill.resource_id, digest: skill.digest })),
        platform: runtimePlatform,
        ...call,
      },
    },
    signal,
  )

  if (!reply.ok || signal.aborted)
    return { ok: false, message: "Server tool disconnected; result unknown. Do not replay automatically." }

  if (reply.value.status !== 200)
    return {
      ok: false,
      message: [401, 403, 409].includes(reply.value.status)
        ? "Server tool authorization or manifest changed. Refresh the enterprise agent before continuing."
        : `Server tool request failed (${reply.value.status}); result may be unknown. Do not replay automatically.`,
    }
  const data = decode(reply.value, decodeToolResult)?.data

  if (
    !data ||
    data.agent_id !== input.id ||
    data.manifest_revision !== manifest.manifest_revision ||
    data.tool_id !== call.tool_id ||
    data.call_id !== call.call_id
  )
    return {
      ok: false,
      message: "Server tool response did not match this call; result unknown. Do not replay automatically.",
    }

  return { ok: true, result: data.result }
}

const decodeManifest = Schema.decodeUnknownOption(
  Schema.Struct({ status: Schema.Literal("success"), data: RuntimeManifest }),
)

const runtimePlatform = process.platform === "win32" ? "win32" : "posix"

type RuntimeFailure = Exclude<RsmAgentResult, { status: "ready" }>

export class RuntimePackageError extends Error {
  constructor(readonly status: RuntimeFailure["status"]) {
    super("Enterprise skill package unavailable")
  }
}

function runtimeFailure(status: number): RuntimeFailure {
  switch (status) {
    case 401:
      return { status: "expired" }
    case 403:
      return { status: "forbidden" }
    case 404:
      return { status: "missing" }
    case 409:
      return { status: "changed" }
    case 422:
      return { status: "incompatible" }
    case 503:
      return { status: "unavailable" }
    default:
      return { status: "failed" }
  }
}

export async function readAgentManifest(
  input: RsmAgentRequest,
  token: string,
  instanceId: string,
  signal?: AbortSignal,
): Promise<{ status: "ready"; manifest: RuntimeManifest } | Exclude<RsmAgentResult, { status: "ready" }>> {
  if (input.id === "." || input.id === "..") return { status: "missing" }
  const path = `/api/desktop/runtime/agents/${encodeURIComponent(input.id)}/manifest?platform=${runtimePlatform}`
  const reply = await requestOrFailure(input.origin, path, { method: "GET", tenant: input.tenantId, token }, signal)

  if (!reply.ok) return { status: "failed" }
  const response = reply.value

  if (response.status !== 200) return runtimeFailure(response.status)
  const manifest = decode(response, decodeManifest)?.data

  if (!manifest) return { status: "incompatible" }

  if (manifest.agent_id !== input.id || manifest.tenant_id !== input.tenantId || manifest.instance_id !== instanceId)
    return { status: "changed" }

  return { status: "ready", manifest }
}

const decodeAuthorization = Schema.decodeUnknownOption(
  Schema.Struct({
    status: Schema.Literal("success"),
    data: Schema.Struct({
      allowed: Schema.Literal(true),
      agent_id: Schema.String,
      manifest_revision: Schema.String,
      intent: Schema.Struct({ kind: Schema.Literal("model") }),
      usable_skill_ids: Schema.optionalKey(Schema.Array(Schema.NonEmptyString)),
      skills: Schema.Array(Schema.Struct({ resource_id: Schema.String, digest: Schema.String })),
    }),
  }),
)

// Only sign-in and explicit installation acquire grants. Never persist them alongside the manifest.
export async function readAgentGrant(
  input: RsmAgentRequest,
  token: string,
  manifest: RuntimeManifest,
  signal?: AbortSignal,
): Promise<AgentAccess.Grant> {
  const skills = manifest.skills.map((skill) => ({ resource_id: skill.resource_id, digest: skill.digest }))

  const reply = await requestOrFailure(
    input.origin,
    "/api/desktop/runtime/authorize",
    {
      method: "POST",
      tenant: input.tenantId,
      token,
      body: {
        agent_id: input.id,
        manifest_revision: manifest.manifest_revision,
        skills,
        intent: { kind: "model" },
        include_usable_skills: true,
        platform: runtimePlatform,
      },
    },
    signal,
  )

  if (!reply.ok) return { status: "failed" }

  if (reply.value.status !== 200) return runtimeFailure(reply.value.status)
  const decision = decode(reply.value, decodeAuthorization)?.data

  if (!decision || decision.agent_id !== input.id || decision.manifest_revision !== manifest.manifest_revision)
    return { status: "changed" }

  const accepted = new Map(decision.skills.map((skill) => [skill.resource_id, skill.digest]))
  // Older hosts only attest distribution, never infer permission to execute a private skill.
  const usable = new Set(decision.usable_skill_ids)

  if (
    decision.skills.length !== skills.length ||
    accepted.size !== skills.length ||
    skills.some((skill) => accepted.get(skill.resource_id) !== skill.digest) ||
    [...usable].some((id) => !accepted.has(id))
  )
    return { status: "changed" }

  return { status: "ready", manifest, usable }
}

// Negotiate the instance before consulting a saved activation.
export async function readRuntimeInstance(
  origin: string,
  token: string,
  signal?: AbortSignal,
): Promise<{ status: "ready"; instanceId: string } | Exclude<RsmAgentResult, { status: "ready" }>> {
  const reply = await requestOrFailure(origin, "/api/desktop/runtime/bootstrap", { method: "GET", token }, signal)

  if (!reply.ok) return { status: "failed" }
  const response = reply.value

  if (response.status === 404) return { status: "unavailable" }

  if (response.status !== 200) return runtimeFailure(response.status)
  const bootstrap = decode(response, decodeBootstrap)

  return bootstrap ? { status: "ready", instanceId: bootstrap.data.instance_id } : { status: "incompatible" }
}

/** Business and authorization requests share one bound: a stalled server must not wedge the account UI. */
export const REQUEST_TIMEOUT_MS = 60_000

/** How long the whole system-browser round trip may take before the attempt is abandoned. */
export const AUTHORIZE_TIMEOUT_MS = 5 * 60 * 1000

export type AccountResult =
  | { readonly ok: true; readonly account: RsmAccount; readonly tenants: readonly RsmTenant[] }
  | { readonly ok: false; readonly failure: RsmFailure }

export type ExchangeResult =
  | { readonly ok: true; readonly token: string }
  | { readonly ok: false; readonly failure: RsmFailure }

export type PermissionResult =
  | { readonly ok: true; readonly permissions: readonly string[]; readonly authorizationMode: string | null }
  | { readonly ok: false; readonly failure: RsmFailure }

type Reply = { readonly status: number; readonly body: string }

function failure(code: RsmFailure["code"], message?: string): RsmFailure {
  return message === undefined ? { code } : { code, message }
}

/** RFC 7636 S256: base64url(sha256(verifier)) without padding. */
export function s256Challenge(verifier: string) {
  return createHash("sha256").update(verifier, "ascii").digest("base64url")
}

export function createPKCE() {
  const verifier = randomBytes(32).toString("base64url")

  return { verifier, challenge: s256Challenge(verifier) }
}

export function createState() {
  return randomBytes(24).toString("base64url")
}

/** The system-browser authorization page for one attempt. */
export function authorizeURL(input: {
  readonly origin: string
  readonly clientId: string
  readonly redirectUri: string
  readonly state: string
  readonly challenge: string
}) {
  const parameters = new URLSearchParams({
    client_id: input.clientId,
    redirect_uri: input.redirectUri,
    code_challenge: input.challenge,
    code_challenge_method: "S256",
    state: input.state,
  })

  return `${input.origin}/auth/desktop/authorize?${parameters.toString()}`
}

type RequestOptions = {
  method: "GET" | "POST"
  token?: string
  tenant?: string
  body?: unknown
  signal?: AbortSignal
  /** Sensitive reads opt out of HTTP caching at every hop. */
  cache?: RequestCache
}

async function request(origin: string, path: string, init: RequestOptions): Promise<Reply> {
  const res = await requestResponse(origin, path, init)

  return { status: res.status, body: await res.text() }
}

export async function readAgentAvatar(origin: string, token: string, tenant: string, id: string) {
  if (id === "." || id === "..") return null

  const response = await requestResponse(
    origin,
    `/api/agents/${encodeURIComponent(id)}/avatar`,
    {
      method: "GET",
      token,
      tenant,
    },
    "image/*",
  )

  const mime = response.headers.get("content-type")?.split(";")[0]

  if (!response.ok || !mime || !["image/png", "image/jpeg", "image/webp", "image/gif"].includes(mime)) return null

  return `data:${mime};base64,${Buffer.from(await response.arrayBuffer()).toString("base64")}`
}

export function sendSyncBatch(origin: string, token: string, tenant: string, body: RsmSync.Batch, signal: AbortSignal) {
  return requestResponse(origin, RsmSync.endpoint, { method: "POST", token, tenant, body, signal, cache: "no-store" })
}

async function requestResponse(origin: string, path: string, init: RequestOptions, accept = "application/json") {
  const headers = new Headers({ Accept: accept })

  if (init.body !== undefined) headers.set("Content-Type", "application/json")

  if (init.token) headers.set("Authorization", `Bearer ${init.token}`)

  if (init.tenant) headers.set("X-Tenant-ID", init.tenant)

  const timeout = AbortSignal.timeout(REQUEST_TIMEOUT_MS)

  const options = {
    method: init.method,
    headers,
    body: init.body === undefined ? undefined : JSON.stringify(init.body),
    signal: init.signal ? AbortSignal.any([init.signal, timeout]) : timeout,
    cache: init.cache,
    credentials: "omit",
    // A credentialed redirect is refused outright: the Bearer must never be replayed to a host the answer chooses.
    redirect: "error",
  } satisfies RequestInit

  // The CLI sync reader uses this module outside Electron and keeps its native transport.
  if (!process.versions.electron) return fetch(`${origin}${path}`, options)

  // Desktop authentication follows the system proxy, just like the browser that authorizes it.
  const { net } = await import("electron")

  return net.fetch(`${origin}${path}`, options)
}

function parseError(reply: Reply) {
  const error = decode(reply, decodeError)

  return error?.status === "error" ? error : undefined
}

// The decoder validates untrusted JSON here, at the boundary; `unknown` is what a parsed body is before that.
// oxlint-disable-next-line anti-slop/no-unknown-parameters -- the decoder is the schema applied to untrusted JSON
function decode<A>(reply: Reply, decoder: (value: unknown) => Option.Option<A>): A | undefined {
  try {
    const parsed = decoder(JSON.parse(reply.body))

    return Option.isSome(parsed) ? parsed.value : undefined
  } catch {
    return undefined
  }
}

/** Exchange the one-time code for this attempt's own native session. */
export async function exchangeCode(input: {
  readonly origin: string
  readonly code: string
  readonly verifier: string
  readonly redirectUri: string
  readonly clientId: string
  readonly signal?: AbortSignal
}): Promise<ExchangeResult> {
  let reply: Reply

  try {
    reply = await request(input.origin, "/auth/desktop/token", {
      method: "POST",
      signal: input.signal,
      body: {
        code: input.code,
        code_verifier: input.verifier,
        client_id: input.clientId,
        redirect_uri: input.redirectUri,
      },
    })
  } catch (error) {
    console.warn("Desktop authorization exchange failed", error instanceof Error ? error.message : "Unknown error")

    return { ok: false, failure: failure("authorization-failed") }
  }

  if (reply.status !== 200) {
    const error = parseError(reply)
    console.warn("Desktop authorization exchange refused", { status: reply.status, code: error?.code })

    if (reply.status === 400 && error?.code === "invalid_client")
      return { ok: false, failure: failure("client-unregistered", error.message) }

    if (reply.status === 403 && error?.code === "password_change_required")
      return { ok: false, failure: failure("password-change-required", error.message) }

    return { ok: false, failure: failure("authorization-failed", error?.message) }
  }

  const token = decode(reply, decodeToken)

  if (token?.status !== "success" || !token.token) return { ok: false, failure: failure("authorization-failed") }

  return { ok: true, token: token.token }
}

/** The account behind the token, with the tenant list this response considers effective. */
export async function readAccount(input: {
  readonly origin: string
  readonly token: string
  readonly signal?: AbortSignal
}): Promise<AccountResult> {
  const reply = await requestOrFailure(input.origin, "/auth/me", { method: "GET", token: input.token }, input.signal)

  if (!reply.ok) return reply

  if (reply.value.status === 401) return { ok: false, failure: failure("session-expired") }

  if (reply.value.status === 403) {
    const error = parseError(reply.value)

    if (error?.code === "password_change_required")
      return { ok: false, failure: failure("password-change-required", error.message) }

    return { ok: false, failure: failure("account-disabled", error?.message) }
  }

  if (reply.value.status !== 200) return { ok: false, failure: failure("unverified") }

  const account = decode(reply.value, decodeAccount)

  if (!account || !account.user.id) return { ok: false, failure: failure("unverified") }

  const username = account.user.username || account.user.display_name

  return {
    ok: true,
    account: {
      userId: account.user.id,
      username,
      displayName: account.user.display_name || username,
      isPlatformAdmin: !!account.user.is_platform_admin,
      mustChangePassword: !!account.must_change_password,
    },
    tenants: account.tenants.map((tenant) => ({ id: tenant.id, code: tenant.code, name: tenant.name })),
  }
}

/** The selected tenant's role permission summary, read with the current native session. */
export async function readPermissions(input: {
  readonly origin: string
  readonly token: string
  readonly tenantId: string
  readonly signal?: AbortSignal
}): Promise<PermissionResult> {
  const reply = await requestOrFailure(
    input.origin,
    "/auth/context",
    { method: "GET", token: input.token, tenant: input.tenantId },
    input.signal,
  )

  if (!reply.ok) return reply

  if (reply.value.status === 401) return { ok: false, failure: failure("session-expired") }

  // Losing the membership between the account read and this request is a tenant answer, not a session one.
  if (reply.value.status === 403) {
    const error = parseError(reply.value)

    // A session that became restricted cannot read any tenant; that is not a lost membership.
    if (error?.code === "password_change_required")
      return { ok: false, failure: failure("password-change-required", error.message) }

    return { ok: false, failure: failure("membership-revoked", error?.message) }
  }

  if (reply.value.status !== 200) return { ok: false, failure: failure("unverified") }

  const context = decode(reply.value, decodeContext)

  if (!context) return { ok: false, failure: failure("unverified") }

  return {
    ok: true,
    permissions: context.effective_permissions,
    authorizationMode: context.authorization_mode ?? null,
  }
}

/** The desktop default-model contract, decoded loosely first so a version or protocol mismatch is named exactly. */
const ModelConfigResponse = Schema.Struct({
  status: Schema.Literal("success"),
  data: Schema.Struct({
    protocol_version: Schema.Number,
    instance_id: Schema.NonEmptyString,
    user_id: Schema.NonEmptyString,
    tenant_id: Schema.NonEmptyString,
    provider: Schema.Struct({
      id: Schema.NonEmptyString,
      name: Schema.String,
      protocol: Schema.String,
      base_url: Schema.NonEmptyString,
    }),
    model: Schema.Struct({
      id: Schema.NonEmptyString,
      name: Schema.String,
      capabilities: RsmModel.Capabilities.pipe(Schema.optional),
      limits: RsmModel.Limits.pipe(Schema.optional),
    }),
    // The schema check below rejects masked placeholders; this field is never logged or returned further.
    api_key: Schema.String,
  }),
})

const decodeModelConfig = Schema.decodeUnknownOption(ModelConfigResponse)

export type ModelConfigResult =
  | { readonly status: "ready"; readonly config: RsmModel.Managed }
  | { readonly status: "expired" }
  | { readonly status: "failed"; readonly failure: RsmModelFailure }

export async function readModelConfig(input: {
  readonly origin: string
  readonly token: string
  readonly tenantId: string
  readonly signal?: AbortSignal
}): Promise<ModelConfigResult> {
  // The body is a credential, so it must not be stored by any HTTP cache between here and the server.
  const reply = await requestOrFailure(
    input.origin,
    "/api/desktop/runtime/model-config",
    { method: "GET", token: input.token, tenant: input.tenantId, cache: "no-store" },
    input.signal,
  )

  if (!reply.ok) return { status: "failed", failure: { code: "model-network" } }

  const response = reply.value

  if (response.status === 401) return { status: "expired" }

  // A 403 is the server's explicit refusal to distribute a key, not a transport failure that may keep the old one.
  if (response.status === 403) return { status: "failed", failure: { code: "model-forbidden" } }

  if (response.status === 404) return { status: "failed", failure: { code: "model-unavailable" } }

  if (response.status >= 500) return { status: "failed", failure: { code: "model-network" } }

  if (response.status !== 200) return { status: "failed", failure: { code: "model-invalid" } }

  const answer = decode(response, decodeModelConfig)

  if (!answer) return { status: "failed", failure: { code: "model-invalid" } }

  const config = answer.data

  if (config.protocol_version !== 1 || config.tenant_id !== input.tenantId)
    return { status: "failed", failure: { code: "model-invalid" } }

  if (!Schema.is(RsmModel.Protocol)(config.provider.protocol))
    return { status: "failed", failure: { code: "model-protocol-unsupported" } }

  // The final decode enforces the non-empty, non-placeholder key and the identity fields together.
  const decoded = Schema.decodeUnknownOption(RsmModel.Managed)(config)

  if (Option.isNone(decoded)) return { status: "failed", failure: { code: "model-invalid" } }

  return { status: "ready", config: decoded.value }
}

/** Revoke the native session on the server that issued it. Only a confirmed answer counts as revoked. */
export async function revokeSession(input: {
  readonly origin: string
  readonly token: string
  readonly signal?: AbortSignal
}) {
  try {
    const reply = await request(input.origin, "/auth/logout", {
      method: "POST",
      token: input.token,
      signal: input.signal,
    })

    if (reply.status === 200 || reply.status === 401) return true

    // A session the server no longer accepts has nothing left to revoke; that is a refused credential, not a
    // refused logout, and this client never sends an Origin that could cause a real `cross_origin` refusal.
    return reply.status === 403 && parseError(reply)?.code === "cross_origin"
  } catch {
    return false
  }
}

async function requestOrFailure(
  origin: string,
  path: string,
  init: { method: "GET" | "POST"; token?: string; tenant?: string; body?: unknown; cache?: RequestCache },
  signal?: AbortSignal,
): Promise<{ readonly ok: true; readonly value: Reply } | { readonly ok: false; readonly failure: RsmFailure }> {
  try {
    return { ok: true, value: await request(origin, path, { ...init, signal }) }
  } catch {
    return { ok: false, failure: failure("unverified") }
  }
}

const PackageFile = Schema.Struct({
  relative_path: Schema.NonEmptyString,
  digest: Schema.NonEmptyString,
  size: Schema.Int,
})

const PackageEntries = Schema.Array(Schema.Struct({ ...PackageFile.fields, body_base64: Schema.String }))

const PackageData = Schema.Struct({
  agent_id: Schema.String,
  manifest_revision: Schema.String,
  resource_id: Schema.String,
  digest: Schema.String,
  platform: Schema.String,
  resources: Schema.Array(PackageFile),
  entries: PackageEntries,
})

export type SkillPackage = typeof PackageData.Type

const decodePackage = Schema.decodeUnknownOption(
  Schema.Struct({ status: Schema.Literal("success"), data: PackageData }),
)

export async function readSkillPackage(
  input: RsmAgentRequest,
  token: string,
  manifest: RuntimeManifest,
  skill: RuntimeManifest["skills"][number],
  signal: AbortSignal,
) {
  const response = await requestResponse(input.origin, "/api/desktop/runtime/skills/package", {
    method: "POST",
    token,
    tenant: input.tenantId,
    signal,
    body: {
      agent_id: input.id,
      manifest_revision: manifest.manifest_revision,
      resource_id: skill.resource_id,
      digest: skill.digest,
      platform: runtimePlatform,
    },
  })

  const data = decode(await packageBody(response), decodePackage)?.data

  if (
    !data ||
    data.agent_id !== input.id ||
    data.manifest_revision !== manifest.manifest_revision ||
    data.resource_id !== skill.resource_id ||
    data.digest !== skill.digest ||
    data.platform !== runtimePlatform
  )
    throw new Error("Enterprise skill package does not match its manifest")

  return data
}

async function packageBody(response: Response) {
  if (!response.ok) throw new RuntimePackageError(runtimeFailure(response.status).status)

  if (!response.body) throw new Error("Enterprise skill package unavailable")
  const chunks: Uint8Array[] = []
  let size = 0
  const reader = response.body.getReader()

  for (;;) {
    const next = await reader.read()

    if (next.done) break
    size += next.value.byteLength

    if (size > 32 * 1024 * 1024) {
      await reader.cancel()
      throw new Error("Enterprise skill package exceeds transfer limit")
    }

    chunks.push(next.value)
  }

  return { status: 200, body: Buffer.concat(chunks).toString("utf8") }
}

const CatalogItem = Schema.Struct({
  resource_id: Schema.NonEmptyString,
  name: Schema.NonEmptyString,
  description: Schema.String,
})

const decodeSkills = Schema.decodeUnknownOption(
  Schema.Struct({
    status: Schema.Literal("success"),
    skills: Schema.Array(
      Schema.Struct({
        ...CatalogItem.fields,
        display_name: Schema.optionalKey(Schema.NullOr(Schema.String)),
        authorization_source: Schema.optionalKey(Schema.String),
        enabled: Schema.Boolean,
        private: Schema.optionalKey(Schema.Boolean),
        layer: Schema.optionalKey(Schema.String),
      }),
    ),
  }),
)

const decodeTools = Schema.decodeUnknownOption(
  Schema.Struct({
    status: Schema.Literal("success"),
    tools: Schema.Array(
      Schema.Struct({
        ...CatalogItem.fields,
        requires_explicit_binding: Schema.optionalKey(Schema.Boolean),
      }),
    ),
  }),
)

export type CatalogScope = Pick<RsmAgentRequest, "origin" | "userId" | "tenantId"> & { instanceId?: string }

export function readSkills(scope: CatalogScope, token: string, signal: AbortSignal) {
  return readCatalog(scope, token, signal, "/api/skills", (reply) => decode(reply, decodeSkills))
}

export function readTools(scope: CatalogScope, token: string, signal: AbortSignal) {
  return readCatalog(scope, token, signal, "/api/tools", (reply) => decode(reply, decodeTools))
}

async function readCatalog<A>(
  scope: CatalogScope,
  token: string,
  signal: AbortSignal,
  path: string,
  parse: (reply: Reply) => A | undefined,
) {
  const reply = await requestOrFailure(
    scope.origin,
    path,
    { method: "GET", tenant: scope.tenantId, token, cache: "no-store" },
    signal,
  )

  if (!reply.ok) return { status: "failed" } as const

  if (reply.value.status === 401) return { status: "expired" } as const

  if (reply.value.status === 403) return { status: "forbidden" } as const

  if ([404, 503].includes(reply.value.status)) return { status: "unavailable" } as const
  const data = reply.value.status === 200 ? parse(reply.value) : undefined

  return data ? ({ status: "ready", data } as const) : ({ status: "failed" } as const)
}

const decodePublicPackage = Schema.decodeUnknownOption(
  Schema.Struct({
    status: Schema.Literal("success"),
    data: Schema.Struct({
      instance_id: Schema.NonEmptyString,
      tenant_id: Schema.NonEmptyString,
      resource_id: Schema.NonEmptyString,
      platform: Schema.String,
      digest: Schema.NonEmptyString,
      resources: Schema.Array(PackageFile),
      entries: Schema.optionalKey(PackageEntries),
    }),
  }),
)

export async function readPublicPackage(
  scope: CatalogScope,
  token: string,
  resource: string,
  signal: AbortSignal,
  known?: string,
) {
  const response = await requestResponse(scope.origin, "/api/experimental/desktop-resources/skill-package", {
    method: "POST",
    token,
    tenant: scope.tenantId,
    signal,
    cache: "no-store",
    body: { resource_id: resource, platform: runtimePlatform, known_digest: known },
  })

  const data = decode(await packageBody(response), decodePublicPackage)?.data

  if (
    !data ||
    data.tenant_id !== scope.tenantId ||
    data.instance_id !== scope.instanceId ||
    data.resource_id !== resource ||
    data.platform !== runtimePlatform ||
    (!data.entries && data.digest !== known)
  )
    throw new Error("Enterprise package identity or revision mismatch")

  return data
}
