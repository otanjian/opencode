export * as RsmSync from "./index.js"

import { and, asc, count, eq, gt, sql } from "drizzle-orm"
import { Effect } from "effect"
import { randomUUID } from "node:crypto"
import type { RsmSync } from "@opencode/schema/rsm-sync"
import type { Session } from "@opencode/schema/session"
import type { SessionMessage } from "@opencode/schema/session-message"
import { Database } from "../database/database.js"
import { SessionHistory } from "../session/history.js"
import { SessionTable, SessionMessageTable } from "../session/sql.js"
import { SyncSessionTable, SyncSourceTable } from "./sql.js"

type DB = Database.Interface["db"]
// Set only by the authenticated desktop's private startup boundary, before projectors start.
let identity: RsmSync.Identity | undefined
export const configure = (value: RsmSync.Identity | undefined) => {
  identity = value
}

export const initialize = Effect.fnUntraced(function* (db: DB, owner = identity) {
  if (!owner) return
  yield* db
    .insert(SyncSourceTable)
    .values({ id: 1, source_id: "src_" + randomUUID(), identity: owner })
    .onConflictDoNothing()
    .run()
    .pipe(Effect.orDie)
  const row = yield* db.select().from(SyncSourceTable).where(eq(SyncSourceTable.id, 1)).get().pipe(Effect.orDie)
  if (
    !row ||
    row.identity.origin !== owner.origin ||
    row.identity.instance_id !== owner.instance_id ||
    row.identity.user_id !== owner.user_id ||
    row.identity.tenant_id !== owner.tenant_id
  )
    return yield* Effect.die(new Error("Sync source identity mismatch"))
  return row.source_id
})

export const capture = (db: DB, sessionID: Session.ID, deleted = false) =>
  identity ? mark(db, sessionID, deleted) : Effect.void

const mark = Effect.fnUntraced(function* (db: DB, sessionID: Session.ID, deleted = false) {
  const row = yield* db.select().from(SessionTable).where(eq(SessionTable.id, sessionID)).get().pipe(Effect.orDie)
  if (!row) return
  const data = {
    info: {
      ...(row.title !== null ? { title: row.title } : {}),
      ...(row.agent ? { agent_id: row.agent } : {}),
      ...(row.parent_id ? { parent_session_id: row.parent_id } : {}),
      ...(row.fork_session_id ? { fork_session_id: row.fork_session_id } : {}),
      ...(row.idle_outcome ? { outcome: row.idle_outcome } : {}),
      created_at: row.time_created,
      updated_at: row.time_updated,
    },
    tokens: {
      input: row.tokens_input,
      output: row.tokens_output,
      reasoning: row.tokens_reasoning,
      cache: { read: row.tokens_cache_read, write: row.tokens_cache_write },
    },
    cost: row.cost,
  }
  yield* db
    .insert(SyncSessionTable)
    .values({ session_id: sessionID, revision: 1, deleted, data })
    .onConflictDoUpdate({
      target: SyncSessionTable.session_id,
      set: { revision: sql`${SyncSessionTable.revision} + 1`, deleted, data },
    })
    .run()
    .pipe(Effect.orDie)
})

/** A reconnect intentionally retransmits current snapshots; there is no second history protocol. */
export const reconcile = Effect.fnUntraced(function* (db: DB) {
  let after: Session.ID | undefined
  for (;;) {
    const ids = yield* db
      .select({ id: SessionTable.id })
      .from(SessionTable)
      .where(after ? gt(SessionTable.id, after) : undefined)
      .orderBy(asc(SessionTable.id))
      .limit(100)
      .all()
      .pipe(Effect.orDie)
    if (!ids.length) break
    yield* db.transaction(() => Effect.forEach(ids, (row) => mark(db, row.id), { discard: true })).pipe(Effect.orDie)
    after = ids.at(-1)!.id
  }
  yield* db
    .update(SyncSessionTable)
    .set({ deleted: true, revision: sql`${SyncSessionTable.revision} + 1` })
    .where(
      and(
        eq(SyncSessionTable.deleted, false),
        sql`not exists (select 1 from ${SessionTable} where ${SessionTable.id} = ${SyncSessionTable.session_id})`,
      ),
    )
    .run()
    .pipe(Effect.orDie)
})

export const read = (db: DB) =>
  db
    .transaction(() =>
      Effect.gen(function* () {
        const pending = gt(SyncSessionTable.revision, SyncSessionTable.acked_revision)
        const total = yield* db
          .select({ value: count() })
          .from(SyncSessionTable)
          .where(pending)
          .get()
          .pipe(Effect.orDie)
        const rows = yield* db
          .select()
          .from(SyncSessionTable)
          .where(pending)
          .orderBy(asc(SyncSessionTable.session_id))
          .limit(10)
          .all()
          .pipe(Effect.orDie)
        const sessions = yield* Effect.forEach(rows, (row) =>
          Effect.gen(function* () {
            if (row.deleted)
              return {
                session_id: row.session_id,
                revision: row.revision,
                deleted: true,
                ...row.data,
                messages: [],
              } satisfies RsmSync.Snapshot
            const session = yield* db
              .select({ revert: SessionTable.revert })
              .from(SessionTable)
              .where(eq(SessionTable.id, row.session_id))
              .get()
              .pipe(Effect.orDie)
            const messages = yield* db
              .select()
              .from(SessionMessageTable)
              .where(eq(SessionMessageTable.session_id, row.session_id))
              .orderBy(asc(SessionMessageTable.seq))
              .all()
              .pipe(Effect.orDie)
            const boundary = session?.revert
              ? messages.findIndex((message) => message.id === session.revert?.messageID)
              : -1
            const visible = boundary === -1 ? messages : messages.slice(0, boundary)
            const decoded = yield* SessionHistory.decodeMessageRowsWithRefs(db, visible)
            return {
              session_id: row.session_id,
              revision: row.revision,
              deleted: false,
              ...row.data,
              messages: decoded.flatMap(readable),
            } satisfies RsmSync.Snapshot
          }),
        )
        return { sessions, pending: total?.value ?? 0 }
      }),
    )
    .pipe(Effect.orDie)

export const acknowledge = (db: DB, accepted: readonly RsmSync.Accepted[]) =>
  db
    .transaction(() =>
      Effect.forEach(
        accepted,
        (item) =>
          db
            .update(SyncSessionTable)
            .set({ acked_revision: item.revision })
            .where(
              and(
                sql`${SyncSessionTable.session_id} = ${item.session_id}`,
                eq(SyncSessionTable.revision, item.revision),
              ),
            )
            .run(),
        { discard: true },
      ),
    )
    .pipe(Effect.orDie)

function readable(message: SessionMessage.MediaInfo): RsmSync.Message[] {
  if (message.type === "assistant") {
    if (!message.time.completed) return []
    return [
      {
        id: message.id,
        role: "assistant",
        parts: message.content.flatMap((part): RsmSync.Part[] => {
          if (part.type === "text") return [{ type: "text", text: part.text }]
          if (part.type !== "tool") return []
          if (part.state.status !== "completed" && part.state.status !== "error") return []
          return [
            {
              type: "tool",
              name: part.name,
              state: part.state.status === "completed" ? "completed" : "failed",
              summary: (part.state.content ?? [])
                .flatMap((item) => (item.type === "text" ? [item.text] : []))
                .join("\n"),
            },
            ...(part.state.content ?? []).flatMap((item): RsmSync.Part[] =>
              item.type === "file" ? [{ type: "file", name: filename(item.name), mime: item.mime }] : [],
            ),
          ]
        }),
      },
    ]
  }
  if (message.type === "user")
    return [
      {
        id: message.id,
        role: "user",
        parts: [
          { type: "text", text: message.text },
          ...(message.files ?? []).map(
            (file): RsmSync.Part => ({ type: "file", name: filename(file.name), mime: file.mime }),
          ),
        ],
      },
    ]
  if (message.type === "compaction" && message.status === "completed")
    return [{ id: message.id, role: "system", parts: [{ type: "text", text: message.summary }] }]
  if (message.type === "shell" && message.status !== "running")
    return [
      {
        id: message.id,
        role: "tool",
        parts: [
          {
            type: "tool",
            name: "shell",
            state: message.status === "exited" ? (message.exit === 0 ? "completed" : "failed") : "interrupted",
            summary: message.output?.output ?? "",
          },
        ],
      },
    ]
  return []
}

function filename(name: string | undefined) {
  return (name ?? "attachment").split(/[\\/]/).at(-1) || "attachment"
}
