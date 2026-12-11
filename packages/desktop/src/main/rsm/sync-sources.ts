import { eq } from "drizzle-orm"
import { Schema } from "effect"
import { RsmSync } from "@opencode/schema/rsm-sync"
import type { Database } from "../storage/database"
import { state } from "../storage/schema"

const Entry = Schema.Struct({ identity: RsmSync.Identity, file: Schema.String })

const decode = Schema.decodeUnknownSync(Schema.fromJsonString(Entry))

const name = "rsm-sync-sources"

const key = (identity: RsmSync.Identity) =>
  JSON.stringify([identity.origin, identity.instance_id, identity.user_id, identity.tenant_id])

export function createSyncSources(db: Database) {
  return {
    register(identity: RsmSync.Identity, file: string) {
      db.insert(state)
        .values({ name, key: key(identity) + file, value: JSON.stringify({ identity, file }), updated_at: Date.now() })
        .onConflictDoNothing()
        .run()
    },
    list(identity: RsmSync.Identity) {
      return db
        .select()
        .from(state)
        .where(eq(state.name, name))
        .all()
        .map((row) => decode(row.value))
        .filter((row) => key(row.identity) === key(identity))
        .map((row) => row.file)
    },
  }
}
