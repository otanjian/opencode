import { Schema } from "effect"
import { SidecarCredentials } from "../service/sidecar-credentials"

const active = Schema.decodeUnknownSync(Schema.Struct({ data: Schema.Record(Schema.String, Schema.Unknown) }))

export async function tasksIdle(servers: readonly SidecarCredentials.Data[]) {
  const checks = await Promise.all(
    servers.map(async (server) => {
      const url = new URL("/api/session/active", server.url)
      const authorization = SidecarCredentials.authorization(server, url.href)

      const response = await fetch(url, {
        headers: authorization ? { Authorization: authorization } : undefined,
        redirect: "error",
        signal: AbortSignal.timeout(5_000),
      })

      if (!response.ok) throw new Error(`Local task check failed (${response.status})`)

      return Object.keys(active(await response.json()).data).length === 0
    }),
  )

  return checks.every(Boolean)
}
