import { Option, Schema } from "effect"
import { RuntimeManifest } from "./client"
import { and, eq, isNotNull, sql } from "drizzle-orm"
import type { RsmAgentRequest } from "../../shared/ipc-rpc/rsm"
import type { Database } from "../storage/database"
import { rsmInstall } from "../storage/schema"

type Scope = Pick<RsmAgentRequest, "origin" | "tenantId" | "userId">

// Keep the original workspace and session database when a resource refresh changes the revision.
const decodeManifest = Schema.decodeUnknownOption(
  Schema.fromJsonString(
    Schema.Struct({
      ...RuntimeManifest.fields,
      workspace_revision: Schema.optionalKey(Schema.NonEmptyString),
    }),
  ),
)

const scopeOf = (scope: Scope) =>
  and(
    eq(rsmInstall.origin, scope.origin),
    eq(rsmInstall.user_id, scope.userId),
    eq(rsmInstall.tenant_id, scope.tenantId),
  )

// A receipt records the user's installation choice. The runtime checks permission on each launch.
export function createAgentInstallations(db: Database) {
  return {
    list(scope: Scope) {
      const rows = db
        .select({ id: rsmInstall.agent_id, revision: rsmInstall.revision })
        .from(rsmInstall)
        .where(scopeOf(scope))
        .all()

      return Object.fromEntries(rows.map((row) => [row.id, row.revision]))
    },
    summaries(scope: Scope) {
      return db
        .select({ id: rsmInstall.agent_id, name: sql<string>`json_extract(${rsmInstall.manifest}, '$.name')` })
        .from(rsmInstall)
        .where(and(scopeOf(scope), isNotNull(rsmInstall.manifest)))
        .all()
    },
    get(scope: Scope, id: string) {
      const row = db
        .select({ revision: rsmInstall.revision, manifest: rsmInstall.manifest })
        .from(rsmInstall)
        .where(and(scopeOf(scope), eq(rsmInstall.agent_id, id)))
        .get()

      if (!row) return

      const manifest = Option.getOrUndefined(decodeManifest(row.manifest))

      return {
        revision: row.revision,
        manifest,
        workspaceRevision: manifest?.workspace_revision ?? manifest?.manifest_revision,
      }
    },
    save(scope: Scope, resource: RuntimeManifest) {
      const id = resource.agent_id
      const revision = JSON.stringify([resource.instance_id, resource.manifest_revision])
      const current = this.get(scope, id)
      const workspace = current?.manifest?.instance_id === resource.instance_id ? current.workspaceRevision : undefined
      const manifest = JSON.stringify({ ...resource, workspace_revision: workspace ?? resource.manifest_revision })
      db.insert(rsmInstall)
        .values({
          origin: scope.origin,
          user_id: scope.userId,
          tenant_id: scope.tenantId,
          agent_id: id,
          revision,
          manifest,
        })
        .onConflictDoUpdate({
          target: [rsmInstall.origin, rsmInstall.user_id, rsmInstall.tenant_id, rsmInstall.agent_id],
          set: { revision, manifest },
        })
        .run()
    },
  }
}
