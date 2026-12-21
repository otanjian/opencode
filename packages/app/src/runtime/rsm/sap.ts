import type { RsmSapConnection, RsmSapServer, RsmSapStatus } from "@/runtime/platform/rsm"

export function configured(connection?: RsmSapConnection) {
  return !!connection?.address && !!connection.user && !!connection.client && connection.hasPassword
}

export function live(server: RsmSapServer) {
  return server.status === "running" || server.status === "external"
}

export function summary(status: RsmSapStatus) {
  if (status.operation && !status.settings.configured && ["install", "retry"].includes(status.operation))
    return "downloading"

  if (status.operation) return "progress"
  const running = status.servers.filter(live).length

  if (running === 2) return "ready"

  if (running) return "partial"

  return status.component === "none" ? "none" : "idle"
}
