import type { RsmIntent, RsmToolCall, RsmToolReply } from "@opencode/schema/rsm-runtime"
import type { RsmModel } from "@opencode/schema/rsm-model"
import type { SapMcp } from "./sap"
import { sapSource, type SapFetch } from "./sap-package"
import type { createChatSync } from "./sync"
import { randomBytes, timingSafeEqual } from "node:crypto"
import * as http from "node:http"
import type { AddressInfo } from "node:net"
import type {
  RsmAgentCatalog,
  RsmAgentRequest,
  RsmAgentResult,
  RsmCatalogSection,
  RsmError,
  RsmStatus,
  RsmWorkbench,
} from "../../shared/ipc-rpc/rsm"
import {
  AUTHORIZE_TIMEOUT_MS,
  authorizeURL,
  createPKCE,
  createState,
  exchangeCode,
  readAccount,
  readAgentAvatar,
  readModelConfig,
  readPermissions,
  readWorkbench,
  readRuntimeInstance,
  readAgentGrant,
  callServerTool,
  readAgentManifest,
  type RuntimeManifest,
  readSkillPackage,
  type SkillPackage,
  revokeSession,
} from "./client"
import { initialState, snapshot, transition, type Command, type Event } from "./machine"
import { AgentAccess } from "./agent-access"
import { publicSource } from "./shared"
import { createCatalog } from "./catalog"
import { enterpriseEnabled, parseEnterpriseOrigin, resolveEnterpriseClientID, resolveEnterpriseOrigin } from "./mode"

/** The loopback host the redirect must come back to; the literal address keeps `localhost` resolution out of it. */
const LOOPBACK_HOST = "127.0.0.1"

import type { createAgentInstallations } from "./installations"
import { callbackPage } from "./callback-page"

export type RsmBrokerOptions = {
  readonly sap?: Pick<SapMcp, "connect" | "matches" | "installFor"> & { request: SapFetch }
  readonly chatSync?: ReturnType<typeof createChatSync>
  /** The runtime acknowledges only durable activations and revalidates a binding on launch. */
  readonly runtime?: (
    request: RsmAgentRequest,
    manifest: RuntimeManifest,
    signal: AbortSignal,
    authorize: (intent: RsmIntent) => Promise<boolean>,
    getPackage: (skill: RuntimeManifest["skills"][number]) => Promise<SkillPackage>,
    callTool: (call: RsmToolCall) => Promise<RsmToolReply>,
  ) => Promise<RsmAgentResult>
  readonly endpoints?: () => NonNullable<RsmStatus["runtimes"]>
  readonly installations?: ReturnType<typeof createAgentInstallations>
  /** Open the system browser. Rejects when no browser could be launched, which ends the attempt. */
  readonly openExternal: (url: string) => Promise<void>
  /** A credential-free link that returns to the window starting this sign-in. */
  readonly returnUrl?: () => string | undefined
  readonly focus?: () => void
  /** Every new snapshot, for the windows; the caller decides how to reach them. */
  readonly onChange: (status: RsmStatus) => void
  /** How long the whole browser round trip may take; the default is the production bound. */
  readonly authorizeTimeoutMs?: number
  /** Whether the managed default model is synced into local runtimes after sign-in. */
  readonly modelSync?: boolean
  /** Installs or releases the in-memory snapshot in every local service; never persisted. */
  readonly modelConfig?: (config: RsmModel.Managed | null) => void
  /** The account's own ordinary service; it follows the verified account and tenant. */
  readonly account?: {
    start(identity: {
      readonly origin: string
      readonly instanceId: string
      readonly userId: string
      readonly tenantId: string
    }): Promise<boolean>
    stop(): void
    endpoint(): { readonly url: string; readonly directory: string; readonly name: string } | undefined
  }
  readonly resourceRoot?: string
  readonly onCatalogChange?: (section: RsmCatalogSection) => void
  readonly invalidate?: (agent: string) => void
}

/** A request the renderer may not make in the current state, reported to it by code. */
export class RsmBrokerError extends Error {
  constructor(
    readonly code: RsmError["code"],
    message?: string,
  ) {
    super(message ?? code)
  }
}

type CallbackResult = { readonly code?: string; readonly error?: string }

type Pending = {
  readonly attempt: number
  readonly server: http.Server
  readonly settle: (result: CallbackResult) => void
  readonly timer: ReturnType<typeof setTimeout>
  readonly returnUrl?: string
  response?: http.ServerResponse
}

/**
 * The account driver: the only place a native Bearer exists.
 *
 * It runs the machine's commands (browser, loopback listener, exchange, account and tenant reads, revocation) and
 * dispatches every result back as an event. A result for an attempt the machine has moved past is dropped, and a
 * token that arrives after its attempt was cancelled is revoked on the origin that issued it instead of published.
 */
export function createRsmBroker(options: RsmBrokerOptions) {
  // The sign-in screen may point the window at another environment before it signs in; nothing else re-aims it.
  let origin = resolveEnterpriseOrigin(process.env)
  const clientId = resolveEnterpriseClientID(process.env)
  const enterprise = enterpriseEnabled(process.env.OPENCODE_FLAGS, import.meta.env.OPENCODE_RSM_DESKTOP === true)
  const modelSync = options.modelSync === true
  let state = initialState()
  let pending: Pending | undefined
  let request: AbortController | undefined
  let modelRequest: AbortController | undefined

  let agentScope = new AbortController()
  let resourceScope = new AbortController()
  let catalog: ReturnType<typeof createCatalog> | undefined
  let access: AgentAccess.State = { status: "idle" }
  const actions = new Map<string, Promise<RsmAgentResult>>()

  const status = (): RsmStatus => {
    const accountRuntime = state.status === "signed-in" ? options.account?.endpoint() : undefined

    const value = {
      ...snapshot(state),
      enabled: enterprise,
      origin,
      modelSync,
      runtimes: [
        ...(options.endpoints?.() ?? []),
        ...(accountRuntime ? [{ key: "rsm-account", ...accountRuntime }] : []),
      ],
      installed:
        state.status === "signed-in" && state.permission.status === "verified" && state.tenantId
          ? (options.installations?.summaries({ origin, userId: state.account.userId, tenantId: state.tenantId }) ?? [])
          : [],
    }

    const launchPermissions = AgentAccess.snapshot(access)
    const result = launchPermissions === undefined ? value : { ...value, launchPermissions }

    return options.chatSync ? { ...result, chatSync: options.chatSync.status() } : result
  }

  const publish = () => options.onChange(status())

  const dispatch = (event: Event) => {
    const next = transition(state, event)

    if (next.state === state) return

    // Model progress never ends an enterprise Agent. Only the session identity (logout, token, account or tenant)
    // invalidates the scope that launched them; a permission refresh resets the launch projection instead.
    const identityChanged =
      state.status === "signed-in" &&
      (next.state.status !== "signed-in" ||
        state.token !== next.state.token ||
        state.account.userId !== next.state.account.userId ||
        state.tenantId !== next.state.tenantId)

    const permissionChanged =
      state.status === "signed-in" && next.state.status === "signed-in" && state.permission !== next.state.permission

    if (identityChanged) {
      agentScope.abort()
      agentScope = new AbortController()
    }

    if (identityChanged || permissionChanged) {
      access = AgentAccess.transition(access, { type: "reset" })
      options.chatSync?.stop()
      resourceScope.abort()
      resourceScope = new AbortController()
      catalog = undefined

      if (
        identityChanged ||
        (next.state.status === "signed-in" &&
          (next.state.permission.status === "failed" || next.state.permission.status === "unavailable"))
      )
        options.sap?.connect()

      if (identityChanged || next.state.status !== "signed-in" || next.state.permission.status !== "verified")
        options.account?.stop()
    }

    state = next.state

    if (pending && state.status !== "authorizing") {
      closePending(pending.attempt, state.status === "signed-in" ? "complete" : "cancelled")
    }

    if (event.type === "permissions.received" && state.status === "signed-in") {
      options.chatSync?.connect({
        origin,
        user_id: state.account.userId,
        tenant_id: event.tenantId,
        token: state.token,
      })
      access = AgentAccess.transition(access, { type: "load", attempt: state.attempt })
      const signal = resourceScope.signal
      const scope = { origin, tenantId: event.tenantId, userId: state.account.userId }
      options.sap?.connect({ scope, source: sapSource(origin, state.token, options.sap.request) })
      void loadResources(scope, state.attempt, state.token, signal)
        .catch((): RsmAgentCatalog => ({ status: "failed" }))
        .then((result) => {
          if (!signal.aborted && result.status === "expired")
            dispatch({ type: "account.failed", attempt: event.attempt, failure: { code: "session-expired" } })
        })

      // Kept separate from account validation: model failure does not sign the account out or block other work.
      if (modelSync) dispatch({ type: "model.sync-requested" })
    }

    next.commands.forEach(execute)
    publish()
  }

  const execute = (command: Command) => {
    if (command.type === "authorize") void authorize(command.attempt)
    else if (command.type === "cancel-authorization") cancelAuthorization(command.attempt, command.token)
    else if (command.type === "read-account") void loadAccount(command.attempt, command.token)
    else if (command.type === "read-permissions") void loadPermissions(command.attempt, command.token, command.tenantId)
    else if (command.type === "read-model") void loadModel(command.attempt, command.token, command.tenantId)
    else if (command.type === "cancel-model") abortModel()
    else if (command.type === "apply-model") applyModel(command.config)
    else if (command.type === "clear-model") clearModel()
    else void revoke(command.attempt, command.token)
  }

  /** Whether `attempt` is still the attempt the machine is waiting on. */
  const current = (attempt: number) => state.status === "authorizing" && state.attempt === attempt

  const abortRequest = () => {
    request?.abort()
    request = undefined
  }

  const nextSignal = () => {
    abortRequest()
    request = new AbortController()

    return request.signal
  }

  function closePending(attempt: number, status: "complete" | "cancelled" = "cancelled") {
    const active = pending

    if (!active || active.attempt !== attempt) return

    pending = undefined
    clearTimeout(active.timer)
    active.settle({ error: "cancelled" })

    if (active.response) {
      active.response.writeHead(200, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" })
      active.response.end(callbackPage(status, active.returnUrl))
    }

    active.server.close()

    if (status === "complete" && !active.returnUrl) options.focus?.()
  }

  async function authorize(attempt: number) {
    const returnUrl = options.returnUrl?.()
    const { verifier, challenge } = createPKCE()
    const stateToken = createState()
    const callbackPath = `/callback/${randomBytes(12).toString("base64url")}`
    const server = await listen()

    if (!server) {
      dispatch({ type: "authorization.failed", attempt, failure: { code: "authorization-failed" } })

      return
    }

    // The attempt was cancelled while the listener was binding: release the port instead of waiting for the timeout.
    if (!current(attempt)) {
      server.close()

      return
    }

    // SAFETY: `listen(0, ...)` bound a TCP socket, so the server address is an AddressInfo rather than a pipe name.
    const port = (server.address() as AddressInfo).port
    const redirectUri = `http://${LOOPBACK_HOST}:${port}${callbackPath}`
    const url = authorizeURL({ origin, clientId, redirectUri, state: stateToken, challenge })

    const result = await new Promise<CallbackResult>((resolve) => {
      let settled = false

      const finish = (value: CallbackResult) => {
        if (settled) return
        settled = true
        resolve(value)
      }

      pending = {
        attempt,
        server,
        settle: finish,
        timer: setTimeout(() => finish({ error: "timeout" }), options.authorizeTimeoutMs ?? AUTHORIZE_TIMEOUT_MS),
        returnUrl,
      }

      server.on("request", (request, response) => {
        const url = new URL(request.url ?? "/", `http://${LOOPBACK_HOST}`)

        if (request.method !== "GET" || url.pathname !== callbackPath) {
          response.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" })
          response.end()

          return
        }

        if (!sameState(url.searchParams.get("state") ?? "", stateToken)) {
          response.writeHead(400, { "Content-Type": "text/html; charset=utf-8" })
          response.end(callbackPage("mismatch", returnUrl))

          return
        }

        const code = url.searchParams.get("code") ?? ""
        const error = url.searchParams.get("error") ?? ""

        if (code && !error) {
          if (!pending || pending.attempt !== attempt || pending.response) {
            response.writeHead(409)
            response.end()

            return
          }

          // Receiving a code is not a successful sign-in. Keep this response until the account is verified.
          pending.response = response
          finish({ code })

          return
        }

        response.writeHead(200, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" })
        response.end(callbackPage("cancelled", returnUrl))
        finish(error === "access_denied" ? { error: "cancelled" } : error ? { error } : { code })
      })

      void options.openExternal(url).catch(() => finish({ error: "browser-failed" }))
    })

    if (pending?.attempt === attempt) clearTimeout(pending.timer)

    if (!current(attempt)) return

    if (result.error === "timeout") {
      dispatch({ type: "authorization.failed", attempt, failure: { code: "authorization-timeout" } })

      return
    }

    if (result.error === "browser-failed" || (!result.code && result.error !== "cancelled")) {
      dispatch({ type: "authorization.failed", attempt, failure: { code: "authorization-failed" } })

      return
    }

    if (!result.code) {
      dispatch({ type: "authorization.failed", attempt, failure: { code: "authorization-cancelled" } })

      return
    }

    const exchanged = await exchangeCode({
      origin,
      code: result.code,
      verifier,
      redirectUri,
      clientId,
      signal: nextSignal(),
    })

    if (!exchanged.ok) {
      dispatch({ type: "authorization.failed", attempt, failure: exchanged.failure })

      return
    }

    // The user cancelled while the code was being exchanged: the late session is revoked on its own origin, never
    // published, and the attempt that replaced it keeps its own state.
    if (!current(attempt)) {
      void revokeSession({ origin, token: exchanged.token })

      return
    }

    dispatch({ type: "authorization.received", attempt, token: exchanged.token })
  }

  function cancelAuthorization(attempt: number, token?: string) {
    abortRequest()
    const active = pending

    if (active?.attempt === attempt) {
      active.settle({ error: "cancelled" })
      closePending(attempt)
    }

    // A token this attempt already exchanged is revoked on the server that issued it.
    if (token) void revokeSession({ origin, token })
  }

  async function loadAccount(attempt: number, token: string) {
    const result = await readAccount({ origin, token, signal: nextSignal() })

    if (!result.ok) {
      dispatch({ type: "account.failed", attempt, failure: result.failure })

      return
    }

    // A signed-in machine reads the account to refresh the tenant list; a login attempt reads it to sign in.
    if (state.status === "signed-in")
      dispatch({ type: "account.refreshed", attempt, account: result.account, tenants: result.tenants })
    else dispatch({ type: "account.received", attempt, account: result.account, tenants: result.tenants })
  }

  async function loadPermissions(attempt: number, token: string, tenantId: string) {
    const result = await readPermissions({ origin, token, tenantId, signal: nextSignal() })

    if (result.ok)
      dispatch({
        type: "permissions.received",
        attempt,
        tenantId,
        permissions: result.permissions,
        authorizationMode: result.authorizationMode,
      })
    else dispatch({ type: "permissions.failed", attempt, tenantId, failure: result.failure })
  }

  /** Aborts only the model read, never the account request an unrelated transition may be waiting on. */
  function abortModel() {
    modelRequest?.abort()
    modelRequest = undefined
  }

  async function loadModel(attempt: number, token: string, tenantId: string) {
    abortModel()
    const controller = new AbortController()
    modelRequest = controller

    const result = await readModelConfig({ origin, token, tenantId, signal: controller.signal })

    if (modelRequest === controller) modelRequest = undefined

    // A superseded or cancelled read never touches the state that replaced it.
    if (state.status !== "signed-in" || state.modelAttempt !== attempt) return

    if (result.status === "ready") {
      dispatch({ type: "model.received", attempt, tenantId, config: result.config })

      return
    }

    if (result.status === "expired") {
      // The native session ended: the account path decides how to sign out, and clearing releases the model.
      dispatch({ type: "account.failed", attempt, failure: { code: "session-expired" } })

      return
    }

    dispatch({ type: "model.failed", attempt, tenantId, failure: result.failure })
  }

  function applyModel(config: RsmModel.Managed) {
    options.modelConfig?.(config)
  }

  function clearModel() {
    options.modelConfig?.(null)
  }

  async function revoke(attempt: number, token: string) {
    const confirmed = await revokeSession({ origin, token })
    dispatch({ type: "logout.settled", attempt, confirmed })
  }

  function catalogSnapshot(refresh?: RsmCatalogSection): RsmAgentCatalog {
    if (state.status !== "signed-in") return { status: "expired" }

    if (!state.tenantId || state.permission.status !== "verified") return { status: "forbidden" }

    if (!catalog) return { status: "unavailable" }

    if (refresh) void catalog[refresh].refresh()

    return catalog.snapshot()
  }

  async function loadResources(
    scope: Pick<RsmAgentRequest, "origin" | "tenantId" | "userId">,
    attempt: number,
    token: string,
    signal: AbortSignal,
  ): Promise<RsmAgentCatalog> {
    const bootstrap =
      options.runtime || options.account || options.resourceRoot
        ? readRuntimeInstance(scope.origin, token, signal)
        : Promise.resolve({ status: "runtime-missing" } as const)

    // Directory metadata is independent of the instance ID needed for package storage.
    if (options.resourceRoot) {
      catalog = createCatalog(
        { root: options.resourceRoot, scope, token, signal },
        (section) => options.onCatalogChange?.(section),
        () => dispatch({ type: "account.failed", attempt, failure: { code: "session-expired" } }),
      )
    }

    const directory =
      catalog?.sync(bootstrap.then((result) => (result.status === "ready" ? result.instanceId : undefined))) ??
      ({ status: "unavailable" } as const)

    const packages = catalog?.skills.pending()
    const instance = await bootstrap

    if (signal.aborted) return { status: "failed" }

    if (instance.status === "expired") return { status: "expired" }

    // The account workspace belongs to the session, even without a server-managed model.
    if (instance.status === "ready")
      void options.account?.start({ ...scope, instanceId: instance.instanceId }).catch(() => false)

    if (access.status !== "loading") return directory
    const installed = options.installations?.list(scope) ?? {}

    const grants = new Map(
      await Promise.all(
        Object.entries(installed).map(async ([id, revision]): Promise<[string, AgentAccess.Grant]> => {
          if (instance.status !== "ready") return [id, instance]
          const input = { ...scope, id, action: "install" } as const
          const resource = await readAgentManifest(input, token, instance.instanceId, signal)

          if (signal.aborted) return [id, { status: "forbidden" }]

          if (resource.status !== "ready") return [id, resource]
          const saved = options.installations?.get(scope, id)
          const changed = revision !== JSON.stringify([instance.instanceId, resource.manifest.manifest_revision])

          if (changed) options.invalidate?.(id)

          if (changed || !saved?.manifest || resource.manifest.skills.length) {
            // The library's download may already be in flight for this exact revision.
            if (usesLibrary(resource.manifest) && (await packages)?.status === "expired")
              return [id, { status: "expired" }]

            if (signal.aborted) return [id, { status: "forbidden" }]

            const result = await activate(input, resource.manifest, token, signal).catch(
              () => ({ status: "failed" }) as const,
            )

            if (result.status !== "ready") return [id, result]
          }

          const grant = await readAgentGrant(input, token, resource.manifest, signal)

          if (
            !signal.aborted &&
            (changed || !saved?.manifest) &&
            grant.status !== "changed" &&
            grant.status !== "expired"
          ) {
            options.installations?.save(scope, resource.manifest)
          }

          return [id, grant]
        }),
      ),
    )

    if (signal.aborted) return { status: "failed" }

    if ([...grants.values()].some((grant) => grant.status === "expired")) return { status: "expired" }

    for (const [id, grant] of grants) {
      if (grant.status === "forbidden" || grant.status === "missing" || grant.status === "changed")
        options.invalidate?.(id)
    }

    access = AgentAccess.transition(access, { type: "loaded", attempt, grants })
    publish()

    return directory
  }

  async function activate(
    input: RsmAgentRequest,
    manifest: RuntimeManifest,
    token: string,
    signal: AbortSignal,
  ): Promise<RsmAgentResult> {
    if (!options.runtime) return { status: "runtime-missing" }

    return options.runtime(
      input,
      manifest,
      signal,
      async (intent) => !signal.aborted && AgentAccess.allows(access, manifest, intent),
      (skill) => readSkillPackage(input, token, manifest, skill, signal),
      async (call) => {
        if (signal.aborted || !AgentAccess.allows(access, manifest, { kind: "model" }))
          return { ok: false, message: "Enterprise session is no longer active." }
        const reply = await callServerTool(input, token, manifest, call, signal)

        return signal.aborted ? { ok: false, message: "Enterprise session changed. Result discarded." } : reply
      },
    )
  }

  function requireSignIn() {
    if (state.status !== "signed-in") throw new RsmBrokerError("not-signed-in")
  }

  async function runAgentAction(input: RsmAgentRequest): Promise<RsmAgentResult> {
    if (state.status !== "signed-in") return { status: "expired" }
    const session = state
    const signal = agentScope.signal

    if (
      session.permission.status !== "verified" ||
      input.origin !== origin ||
      session.account.userId !== input.userId ||
      session.tenantId !== input.tenantId
    )
      return { status: "forbidden" }

    if (!options.runtime || !options.installations) return { status: "runtime-missing" }

    const permissions = access

    if (permissions.status !== "ready") return { status: "forbidden" }
    const installed = input.action === "launch" ? options.installations.get(input, input.id) : undefined

    if (input.action === "launch" && !installed) return { status: "missing" }

    // Launch uses the login snapshot. Installing a new definition still negotiates its distribution.
    const resource =
      input.action === "launch"
        ? (AgentAccess.grant(permissions, input.id) ?? { status: "forbidden" as const })
        : await readInstallManifest(input, session.token, signal)

    if (signal.aborted) return { status: "forbidden" }

    if (resource.status !== "ready") return resource

    if (
      installed &&
      installed.revision !== JSON.stringify([resource.manifest.instance_id, resource.manifest.manifest_revision])
    )
      return { status: "changed" }

    if (input.action === "install" && usesLibrary(resource.manifest)) {
      const synced = await catalog?.skills.pending()

      if (synced?.status === "expired") return { status: "expired" }

      if (signal.aborted) return { status: "forbidden" }
    }

    const run = (request: RsmAgentRequest) => activate(request, resource.manifest, session.token, signal)

    if (!installed?.manifest) {
      const saved = await run({ ...input, action: "install" })

      if (signal.aborted) return { status: "forbidden" }

      if (saved.status !== "ready") return saved

      if (input.action === "install") {
        const grant = await readAgentGrant(input, session.token, resource.manifest, signal)

        if (signal.aborted || access.status !== "ready" || access.attempt !== permissions.attempt)
          return { status: "forbidden" }

        if (grant.status === "expired" || grant.status === "changed") return grant
        access = AgentAccess.transition(access, {
          type: "installed",
          attempt: permissions.attempt,
          id: input.id,
          grant,
        })
      }

      options.installations.save(input, resource.manifest)
      publish()

      if (input.action === "install") {
        // Only this explicit action has both a saved definition and the final execution grant.
        if (AgentAccess.allows(access, resource.manifest, { kind: "model" }) && options.sap?.matches(input.id))
          void options.sap.installFor(input.id)?.catch(() => undefined)

        return saved
      }
    }

    const result = await run(input)

    if (signal.aborted) return { status: "forbidden" }

    if (result.status === "ready") publish()

    return result
  }

  return {
    expireSession() {
      if (state.status === "signed-in")
        dispatch({ type: "account.failed", attempt: state.attempt, failure: { code: "session-expired" } })
    },
    status,

    agentAction(input: RsmAgentRequest): Promise<RsmAgentResult> {
      const key = JSON.stringify([state.attempt, input.origin, input.userId, input.tenantId, input.id, input.action])
      const pending = actions.get(key)

      if (pending) return pending

      const session = state

      const result = runAgentAction(input)
        .then((result) =>
          input.action === "install" && result.status === "changed" && state === session
            ? runAgentAction(input)
            : result,
        )
        .then((result) => {
          if (result.status === "expired" && state === session && session.status === "signed-in") {
            dispatch({ type: "account.failed", attempt: session.attempt, failure: { code: "session-expired" } })
          }

          return result
        })
        .catch((): RsmAgentResult => ({ status: "failed" }))
        .finally(() => actions.delete(key))

      actions.set(key, result)

      return result
    },

    async listWorkbench(): Promise<RsmWorkbench> {
      if (state.status !== "signed-in") return { status: "expired" }

      if (!state.tenantId || state.permission.status !== "verified") return { status: "forbidden" }
      const session = state
      const result = await readWorkbench(origin, state.token, state.tenantId)

      // A logout or team switch can finish while the directory is being read.
      if (state !== session) return { status: "failed" }

      if (result.status === "expired")
        dispatch({ type: "account.failed", attempt: session.attempt, failure: { code: "session-expired" } })

      if (result.status !== "ready") return result

      const installed =
        options.installations?.list({ origin, userId: session.account.userId, tenantId: session.tenantId! }) ?? {}

      return {
        ...result,
        agents: result.agents.map((agent) => (options.sap?.matches(agent.id) ? { ...agent, sap: true } : agent)),
        installed: result.agents.filter((agent) => Object.hasOwn(installed, agent.id)).map((agent) => agent.id),
      }
    },

    catalogSnapshot,
    async agentCatalog(): Promise<RsmAgentCatalog> {
      return catalog ? catalog.sync() : catalogSnapshot()
    },

    async agentAvatar(id: string) {
      if (state.status !== "signed-in" || state.permission.status !== "verified" || !state.tenantId) return null
      const session = state
      const image = await readAgentAvatar(origin, state.token, state.tenantId, id).catch(() => null)

      return state === session ? image : null
    },

    setServer(raw: string): RsmStatus {
      // A live attempt or session belongs to the origin that issued it; switching underneath would verify against
      // the wrong server.
      if (state.status === "signed-in" || state.status === "authorizing") throw new RsmBrokerError("session-active")

      const next = parseEnterpriseOrigin(raw)

      if (!next) throw new RsmBrokerError("invalid-origin")

      if (next !== origin) {
        origin = next
        publish()
      }

      return status()
    },

    login(): RsmStatus {
      dispatch({ type: "login.requested" })

      return status()
    },

    cancelLogin(): RsmStatus {
      dispatch({ type: "login.cancelled" })

      return status()
    },

    selectTenant(tenantId: string): RsmStatus {
      requireSignIn()

      if (state.status === "signed-in" && !state.tenants.some((tenant) => tenant.id === tenantId))
        throw new RsmBrokerError("invalid-tenant")
      dispatch({ type: "tenant.selected", tenantId })

      return status()
    },

    revalidate(): RsmStatus {
      requireSignIn()
      dispatch({ type: "revalidate.requested" })

      return status()
    },

    refreshModel(): RsmStatus {
      requireSignIn()

      if (!modelSync) throw new RsmBrokerError("disabled")
      dispatch({ type: "model.refresh-requested" })

      return status()
    },

    logout(): RsmStatus {
      if (state.status !== "signed-in" && state.status !== "authorizing") throw new RsmBrokerError("not-signed-in")
      dispatch({ type: "logout.requested" })

      return status()
    },

    dispose() {
      options.sap?.connect()
      options.chatSync?.stop()
      options.account?.stop()
      agentScope.abort()
      resourceScope.abort()
      catalog = undefined
      abortRequest()
      abortModel()
      clearModel()
      const active = pending

      if (!active) return
      closePending(active.attempt)
    },
  }
}

export type RsmBroker = ReturnType<typeof createRsmBroker>

function usesLibrary(manifest: RuntimeManifest) {
  return manifest.skills.some((skill) => publicSource(skill.authorization_source, skill.resource_id))
}

async function readInstallManifest(input: RsmAgentRequest, token: string, signal: AbortSignal) {
  const instance = await readRuntimeInstance(input.origin, token, signal)

  if (instance.status !== "ready") return instance

  return readAgentManifest(input, token, instance.instanceId, signal)
}

function listen() {
  return new Promise<http.Server | undefined>((resolve) => {
    const server = http.createServer()
    server.on("clientError", (_error, socket) => socket.destroy())
    server.once("error", () => resolve(undefined))
    server.listen(0, LOOPBACK_HOST, () => {
      server.removeAllListeners("error")
      resolve(server)
    })
  })
}

function sameState(actual: string, expected: string) {
  const left = Buffer.from(actual)
  const right = Buffer.from(expected)

  return left.length === right.length && timingSafeEqual(left, right)
}
