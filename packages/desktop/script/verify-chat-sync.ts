// Uses only the disposable native accounts created by rsmagent/tests/_desktop_sync_server.py.
// Usage: bun script/verify-chat-sync.ts <private-info.json> <forwarded-origin> <report.json>
import assert from "node:assert/strict"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"
import { DatabaseSync } from "node:sqlite"
import { RsmSync } from "@opencode/schema/rsm-sync"
import { Schema } from "effect"
import { createChatSync } from "../src/main/rsm/sync"
import { sendSyncBatch } from "../src/main/rsm/client"
import { openSyncReader } from "../src/main/rsm/sync-reader"

const info = await Bun.file(process.argv[2]!).json()

assert(String(info.root).includes("desktop-sync-integration-"), "Use a disposable integration server")

const origin = new URL(process.argv[3]!).origin

const root = await mkdtemp(path.join(tmpdir(), "rsm-sync-integration-"))

const core = path.resolve(import.meta.dir, "../../core")

const command = [process.execPath, "run", "--cwd", path.resolve(import.meta.dir, "../../cli"), "src/index.ts"]

const identity = { origin, instance_id: info.instance_id, tenant_id: info.tenant_id, user_id: info.users[0].user_id }

const file = path.join(root, "sessions.db")

const report: { user_id: string; source_id: string; snapshot: RsmSync.Snapshot }[] = []

async function fixture(operation: string, session_id?: string) {
  await Bun.write(
    path.join(root, "input.json"),
    JSON.stringify({ root, file, identity, operation, session_id, output: path.join(root, "snapshot.json") }),
  )

  const child = Bun.spawn([process.execPath, "test/fixture/rsm-sync-source.ts", path.join(root, "input.json")], {
    cwd: core,
    stdout: "ignore",
    stderr: "pipe",
  })

  assert.equal(await child.exited, 0, await new Response(child.stderr).text())

  return Bun.file(path.join(root, "snapshot.json")).json()
}

async function upload(user = info.users[0], expectedFailure?: string) {
  const done = Promise.withResolvers<RsmSync.Status>()
  let running = false

  const sync = createChatSync({
    command: async () => command,
    sources: async () => [file],
    expired: () => done.reject(new Error("Synthetic account expired")),
    changed: () => {
      const status = sync.status()

      if (status.status === "syncing") running = true

      if (status.status === "failed" || (running && status.status === "waiting")) done.resolve(status)
    },
  })

  const timer = setTimeout(() => done.reject(new Error("Sync timeout")), 45000)

  try {
    sync.connect({ origin, user_id: user.user_id, tenant_id: identity.tenant_id, token: user.token })
    const status = await done.promise

    if (expectedFailure) assert.equal(status.failure, expectedFailure)
    else {
      assert.equal(status.status, "waiting", JSON.stringify(status))
      assert.equal(status.pending, 0)
    }

    return status
  } finally {
    clearTimeout(timer)
    sync.stop()
  }
}

try {
  const seed = await fixture("seed")
  const reader = await openSyncReader({ file, identity, command, reconcile: false, signal: AbortSignal.timeout(30000) })
  const source_id = reader.source_id
  const first = (await reader.read()).sessions[0]!
  reader.close()
  await upload()
  await fixture("update", seed.session_id)
  await upload()
  const replay: RsmSync.Batch = { protocol_version: 1, instance_id: identity.instance_id, source_id, sessions: [first] }

  // Simulate a lost HTTP acknowledgement and a delayed older snapshot with the same request versions.
  for (let attempt = 0; attempt < 2; attempt++) {
    const response = await sendSyncBatch(
      origin,
      info.users[0].token,
      identity.tenant_id,
      replay,
      AbortSignal.timeout(30000),
    )

    assert.equal(response.status, 200)
    const receipt = Schema.decodeUnknownSync(RsmSync.Receipt)(await response.json())
    assert.equal(receipt.data.accepted[0]!.revision, first.revision)
  }

  await upload(info.users[1], "source")

  const isolated = await sendSyncBatch(
    origin,
    info.users[1].token,
    identity.tenant_id,
    replay,
    AbortSignal.timeout(30000),
  )

  assert.equal(isolated.status, 200)
  report.push({ user_id: info.users[1].user_id, source_id, snapshot: first })
  await fixture("delete", seed.session_id)
  await upload()
  // Restarting the sender retains the stable source and exact acknowledgements.
  await upload()
  const db = new DatabaseSync(file)

  const saved = db
    .prepare("select revision, acked_revision, data from sync_session where session_id=?")
    .get(seed.session_id)

  assert(saved)
  assert.equal(saved.revision, saved.acked_revision)
  const data = Schema.decodeUnknownSync(Schema.Struct({ revision: Schema.Number, data: Schema.String }))(saved)

  const deleted = Schema.decodeUnknownSync(RsmSync.Snapshot)({
    session_id: seed.session_id,
    revision: data.revision,
    deleted: true,
    messages: [],
    ...JSON.parse(data.data),
  })

  db.close()
  assert.equal(deleted.tokens.input, 25)
  assert.equal(deleted.cost, 0.0000000246)
  report.push({ user_id: identity.user_id, source_id, snapshot: deleted })
  await Bun.write(process.argv[4]!, JSON.stringify({ tenant_id: identity.tenant_id, rows: report }, null, 2))
  console.log(
    JSON.stringify({
      checks: [
        "real-core-session",
        "private-reader",
        "main-uploader",
        "revision-update",
        "lost-ack-replay",
        "wrong-source-identity-refused",
        "same-ids-different-owner",
        "delete-keeps-totals",
        "restart",
      ],
      expectedRows: report.length,
    }),
  )
} finally {
  await rm(root, { recursive: true, force: true })
}
