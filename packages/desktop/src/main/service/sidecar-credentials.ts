export * as SidecarCredentials from "./sidecar-credentials"

import { sameLoopbackServer } from "@opencode/app/loopback"
import type { ServerEndpoint } from "@opencode/plugin/gui/main"
import type { ServerReadyData } from "../../shared/ipc-contract"
import type { PluginEndpoint } from "../../shared/ipc-rpc/plugins"

export type Data = ServerReadyData & { password: string | null }

// The renderer talks to the sidecar without an Authorization header; the main process adds it from
// here so GET requests stay CORS-simple and skip the preflight round trip. Both the initial connection
// and every reconnect publish the current endpoint.
let current: Data | undefined

const listeners = new Set<() => void>()

export function set(data: Data) {
  current = data
  listeners.forEach((listener) => listener())
}

export function get() {
  return current
}

/** Runs `listener` after each `set`: the first connection and every reconnect. Returns a function that stops it. */
export function onChange(listener: () => void) {
  listeners.add(listener)

  return () => void listeners.delete(listener)
}

/** What the renderer learns about the sidecar: its origin, never its credential. */
export function ready(data: Data): ServerReadyData {
  return { url: data.url }
}

const enterpriseCredentials = new Map<string, Data & { id: string }>()

export function enterprise(url: string, connection?: { id: string; password: string }) {
  if (connection) enterpriseCredentials.set(url, { url, ...connection })
  else enterpriseCredentials.delete(url)
}

/** Desktop-owned connections only. External servers continue independently of a desktop restart. */
export function connected() {
  const servers: Data[] = [...enterpriseCredentials.values()]

  if (current) servers.push(current)

  return servers
}

export function rendererAuthorization(url: string) {
  if (!URL.canParse(url)) return

  return authorization(current, url) ?? authorization(enterpriseCredentials.get(new URL(url).origin), url)
}

export function pluginEndpoint(plugin: string | undefined, endpoint: PluginEndpoint): ServerEndpoint {
  // The pane uses Node HTTP, outside the renderer's header injection. Only trust the exact
  // endpoint registered by the desktop, never another loopback port or a window-supplied alias.
  const engine = plugin === "browser" && !endpoint.password ? enterpriseCredentials.get(endpoint.url) : undefined
  const local = engine?.id === endpoint.id ? engine : undefined

  const header = endpoint.password
    ? `Basic ${Buffer.from(`opencode:${endpoint.password}`).toString("base64")}`
    : authorization(local ?? current, endpoint.url)

  return {
    ...endpoint,
    headers: header ? { authorization: header } : {},
    sameMachine: !!local || sameLoopbackServer(endpoint.url, current?.url),
  }
}

export function authorization(sidecar: Data | undefined, url: string) {
  if (!sidecar?.password || !URL.canParse(url)) return

  if (new URL(url).origin !== sidecar.url) return

  return `Basic ${Buffer.from(`opencode:${sidecar.password}`).toString("base64")}`
}
