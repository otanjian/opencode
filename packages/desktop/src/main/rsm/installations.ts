import { Option, Schema } from "effect"
import { RuntimeManifest } from "./client"
import { and, eq, isNotNull, sql } from "drizzle-orm"
import type { RsmAgentRequest } from "../../shared/ipc-rpc/rsm"
import type { Database } from "../storage/database"
import { rsmInstall } from "../storage/schema"

type Scope = Pick<RsmAgentRequest, "origin" | "tenantId" | "userId">

const decodeManifest = Schema.decodeUnknownOption(Schema.fromJsonString(RuntimeManifest))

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
    /** Every manifest this account saved, decoded. A row whose manifest no longer decodes is left out. */
    manifests(scope: Scope) {
      return db
        .select({ manifest: rsmInstall.manifest })
        .from(rsmInstall)
        .where(and(scopeOf(scope), isNotNull(rsmInstall.manifest)))
        .all()
        .flatMap((row) => {
          const manifest = Option.getOrUndefined(decodeManifest(row.manifest))

          return manifest ? [manifest] : []
        })
    },
    get(scope: Scope, id: string) {
      const row = db
        .select({ revision: rsmInstall.revision, manifest: rsmInstall.manifest })
        .from(rsmInstall)
        .where(and(scopeOf(scope), eq(rsmInstall.agent_id, id)))
        .get()

      if (!row) return

      return { revision: row.revision, manifest: Option.getOrUndefined(decodeManifest(row.manifest)) }
    },
    save(scope: Scope, resource: RuntimeManifest) {
      const id = resource.agent_id
      const revision = JSON.stringify([resource.instance_id, resource.manifest_revision])
      const manifest = JSON.stringify(resource)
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
