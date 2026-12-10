import { integer, sqliteTable, text } from "drizzle-orm/sqlite-core"
import type { RsmSync } from "@opencode/schema/rsm-sync"
import type { Session } from "@opencode/schema/session"

export const SyncSourceTable = sqliteTable("sync_source", {
  id: integer().primaryKey(),
  source_id: text().notNull(),
  identity: text({ mode: "json" }).$type<RsmSync.Identity>().notNull(),
})

// No session foreign key: the final cumulative values must survive deletion.
export const SyncSessionTable = sqliteTable("sync_session", {
  session_id: text().$type<Session.ID>().primaryKey(),
  revision: integer().notNull(),
  acked_revision: integer().notNull().default(0),
  deleted: integer({ mode: "boolean" }).notNull().default(false),
  data: text({ mode: "json" }).$type<Pick<RsmSync.Snapshot, "info" | "tokens" | "cost">>().notNull(),
})
