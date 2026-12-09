import type { RsmAgentRequest, RsmPlatform } from "@/runtime/platform/rsm"
import { ServerConnection } from "@/runtime/server/registry"

type Binding = Omit<RsmAgentRequest, "action"> & { localId: string }

export async function installedAgentDraft(rsm: RsmPlatform, binding: Binding, server: string) {
  const status = await rsm.status()
  const endpoint = status.runtimes?.find((item) => item.key === server)

  if (
    !endpoint ||
    (endpoint.agentId !== undefined && endpoint.agentId !== binding.id) ||
    status.origin !== binding.origin ||
    status.tenantId !== binding.tenantId ||
    status.account?.userId !== binding.userId ||
    status.permission?.status !== "verified"
  )
    return

  return { server: ServerConnection.Key.make(server), directory: endpoint.directory, rsmAgent: binding }
}
