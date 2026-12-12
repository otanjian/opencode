import type { RsmIntent, RsmToolCall, RsmToolReply } from "@opencode/schema/rsm-runtime"
import type { RsmModel } from "@opencode/schema/rsm-model"
import type { createChatSync } from "./sync"
import { randomBytes, timingSafeEqual } from "node:crypto"
import * as http from "node:http"
import type { AddressInfo } from "node:net"
import type {
  RsmAgentCatalog,
  RsmAgentRequest,
  RsmAgentResult,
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
  authorizeAgentLaunch,
  callServerTool,
  readAgentManifest,
  type RuntimeManifest,
  readSkillPackage,
  type SkillPackage,
  revokeSession,
} from "./client"
import { initialState, snapshot, transition, type Command, type Event } from "./machine"
import { AgentAccess } from "./agent-access"
import { enterpriseEnabled, parseEnterpriseOrigin, resolveEnterpriseClientID, resolveEnterpriseOrigin } from "./mode"

/** The loopback host the redirect must come back to; the literal address keeps `localhost` resolution out of it. */
const LOOPBACK_HOST = "127.0.0.1"

import type { createAgentInstallations } from "./installations"
import { callbackPage } from "./callback-page"

export type RsmBrokerOptions = {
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
  readonly returnUrl?: () => string
  /** Every new snapshot, for the windows; the caller decides how to reach them. */
  readonly onChange: (status: RsmStatus) => void
  /** How long the whole browser round trip may take; the default is the production bound. */
  readonly authorizeTimeoutMs?: number
  /** Whether the managed default model is synced into local runtimes after sign-in. */
  readonly modelSync?: boolean
  /** Installs or releases the in-memory snapshot in every local service; never persisted. */
  readonly modelConfig?: (config: RsmModel.Managed | null) => void
  /** The account's own ordinary service; it starts once a snapshot is active and stops when it is released. */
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
  /** MCP server names this desktop connects for an agent, so its catalog lists the sources it actually has. */
  readonly catalogMcp?: (manifest: RuntimeManifest) => readonly string[]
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
    if (
      state.status === "signed-in" &&
      (next.state.status !== "signed-in" ||
        state.token !== next.state.token ||
        state.account.userId !== next.state.account.userId ||
        state.tenantId !== next.state.tenantId)
    ) {
      agentScope.abort()
      options.chatSync?.stop()
      options.account?.stop()
      agentScope = new AbortController()
      access = AgentAccess.transition(access, { type: "reset" })
    } else if (
      state.status === "signed-in" &&
      next.state.status === "signed-in" &&
      state.permission !== next.state.permission
    ) {
      access = AgentAccess.transition(access, { type: "reset" })
      options.chatSync?.stop()

      if (next.state.permission.status !== "verified") options.account?.stop()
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
      void loadLaunchPermissions(state.attempt, state.token, event.tenantId, agentScope.signal)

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

  async function loadLaunchPermissions(attempt: number, token: string, tenantId: string, signal: AbortSignal) {
    if (state.status !== "signed-in") return
    const scope = { origin, userId: state.account.userId, tenantId }
    const installed = options.installations?.list(scope) ?? {}

    const instance =
      options.runtime || options.account
        ? await readRuntimeInstance(origin, token, signal)
        : ({ status: "runtime-missing" } as const)

    if (signal.aborted || state.status !== "signed-in" || state.token !== token || state.tenantId !== tenantId) return

    // Chat ownership does not depend on distributing a managed model or its key.
    if (instance.status === "ready" && state.permission.status === "verified")
      void options.account?.start({ ...scope, instanceId: instance.instanceId }).catch(() => false)

    const grants = new Map(
      await Promise.all(
        Object.entries(installed).map(async ([id, revision]): Promise<[string, AgentAccess.Grant]> => {
          if (instance.status !== "ready") return [id, instance]
          const input = { ...scope, id, action: "launch" } as const
          const manifest = options.installations?.get(scope, id)?.manifest

          const resource = manifest
            ? { status: "ready" as const, manifest }
            : await readAgentManifest(input, token, instance.instanceId, signal)

          if (resource.status !== "ready") return [id, resource]

          if (
            revision !== JSON.stringify([instance.instanceId, resource.manifest.manifest_revision]) ||
            resource.manifest.instance_id !== instance.instanceId
          )
            return [id, { status: "changed" }]
          const refusal = await authorizeAgentLaunch(input, token, resource.manifest, signal)

          return [id, refusal ?? resource]
        }),
      ),
    )

    if (signal.aborted) return

    if (instance.status === "expired" || [...grants.values()].some((grant) => grant.status === "expired")) {
      dispatch({ type: "account.failed", attempt: state.attempt, failure: { code: "session-expired" } })

      return
    }

    access = AgentAccess.transition(access, { type: "loaded", attempt, grants })
    publish()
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

    const activate = options.runtime

    const run = (request: RsmAgentRequest) =>
      activate(
        request,
        resource.manifest,
        signal,
        async (intent) =>
          !signal.aborted &&
          !(await authorizeAgentLaunch(input, session.token, resource.manifest, signal, intent)) &&
          !signal.aborted,
        (skill) => readSkillPackage(input, session.token, resource.manifest, skill, signal),
        async (call) => {
          if (signal.aborted) return { ok: false, message: "Enterprise session is no longer active." }
          const reply = await callServerTool(input, session.token, resource.manifest, call, signal)

          return signal.aborted ? { ok: false, message: "Enterprise session changed; result discarded." } : reply
        },
      )

    if (signal.aborted) return { status: "forbidden" }

    if (!installed?.manifest) {
      const saved = await run({ ...input, action: "install" })

      if (signal.aborted) return { status: "forbidden" }

      if (saved.status !== "ready") return saved

      if (input.action === "install") {
        const refusal = await authorizeAgentLaunch(input, session.token, resource.manifest, signal)

        if (signal.aborted) return { status: "forbidden" }

        if (refusal?.status === "expired" || refusal?.status === "changed") return refusal
        access = AgentAccess.transition(access, {
          type: "installed",
          attempt: permissions.attempt,
          id: input.id,
          grant: refusal ?? resource,
        })
      }

      options.installations.save(input, resource.manifest)
      publish()

      if (input.action === "install") return saved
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
        .then((result) => {
          // MCP discovery can change the manifest while its packages download. Refresh this read-only install once.
          if (input.action === "install" && result.status === "changed" && state === session)
            return runAgentAction(input)

          return result
        })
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
        installed: result.agents.filter((agent) => Object.hasOwn(installed, agent.id)).map((agent) => agent.id),
      }
    },

    /**
     * The skills and tools the server declares for every agent this account installed.
     *
     * The server is asked each time so a skill or tool added there shows without a reinstall; a saved manifest stands
     * in only for the agent whose manifest could not be read now.
     */
    async agentCatalog(): Promise<RsmAgentCatalog> {
      if (state.status !== "signed-in") return { status: "expired" }

      if (!state.tenantId || state.permission.status !== "verified") return { status: "forbidden" }

      if (!options.installations) return { status: "unavailable" }

      const session = state
      const scope = { origin, userId: session.account.userId, tenantId: state.tenantId }
      const saved = options.installations.manifests(scope)

      if (saved.length === 0) return { status: "ready", agents: [] }
      const signal = agentScope.signal
      const instance = await readRuntimeInstance(origin, session.token, signal)

      if (instance.status === "expired") {
        dispatch({ type: "account.failed", attempt: session.attempt, failure: { code: "session-expired" } })

        return { status: "expired" }
      }

      const manifests = await Promise.all(
        saved.map(async (manifest) => {
          if (instance.status !== "ready") return manifest
          const input = { ...scope, id: manifest.agent_id, action: "install" as const }
          const fresh = await readAgentManifest(input, session.token, instance.instanceId, signal)

          return fresh.status === "ready" ? fresh.manifest : manifest
        }),
      )

      // A logout, tenant switch or session replacement finishes while the manifests are being read.
      if (state !== session || signal.aborted) return { status: "failed" }

      return {
        status: "ready",
        agents: manifests.map((manifest) => ({
          id: manifest.agent_id,
          name: manifest.name,
          tools: manifest.tools.map((tool) => ({
            id: tool.tool_id,
            required: tool.required,
            execution: tool.execution,
            compatibility: tool.compatibility,
          })),
          skills: manifest.skills.map((skill) => ({
            id: skill.resource_id,
            name: skill.name,
            description: skill.description,
            required: skill.required,
            platform: skill.platform,
            dependencies: skill.dependencies,
            missing: skill.missing_dependencies,
            files: skill.resources.length,
          })),
          mcp: [...(options.catalogMcp?.(manifest) ?? [])],
          toolsEnumerated: manifest.requirements.tools_enumerated,
          withheld: manifest.requirements.withheld_skills,
          invalid: manifest.requirements.invalid_skills.map((item) => ({ id: item.resource_id, code: item.code })),
        })),
      }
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
      options.chatSync?.stop()
      options.account?.stop()
      agentScope.abort()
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
