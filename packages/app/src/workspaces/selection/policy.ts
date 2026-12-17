import { ServerConnection } from "@/runtime/server/registry"
import type { Platform } from "@/runtime/platform/platform"

export function directoryPickerKind(platform: Platform["platform"], server: ServerConnection.Any, ownUrl?: string) {
  // RSM account and agent runtimes use separate ports but share the desktop filesystem.
  const rsm = server.type === "plugin" && server.plugin === "rsm"

  if (platform === "desktop" && (rsm || ServerConnection.local(server, ownUrl))) return "native" as const

  return "server" as const
}
