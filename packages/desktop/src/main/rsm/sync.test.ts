import { expect, jest, spyOn, test } from "bun:test"
import { copyFile, mkdir, mkdtemp, rm } from "node:fs/promises"
import { createHash } from "node:crypto"
import { tmpdir } from "node:os"
import path from "node:path"
import { DatabaseSync } from "node:sqlite"
import { Schema } from "effect"
import { RsmSync } from "@opencode/schema/rsm-sync"
import { createChatSync } from "./sync"
import { openSyncReader } from "./sync-reader"
import { createSyncSources } from "./sync-sources"
import { openDatabase } from "../storage/database"
import { createAgentInstallations } from "./installations"
import { createDesktopRuntime } from "./runtime"

test("an early timer keeps polling without requiring a manual retry", async () => {
  jest.useFakeTimers()
  const now = spyOn(Date, "now").mockReturnValue(1000)
  const first = Promise.withResolvers<void>()
  const second = Promise.withResolvers<void>()
  let polls = 0

  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch: () => Response.json({ status: "success", data: { protocol_version: 1, instance_id: "inst_test" } }),
  })

  const sync = createChatSync({
    command: async () => [],
    sources: async () => {
      polls++

      return []
    },
    changed: () => {
      if (sync.status().status !== "waiting") return

      if (polls === 1) first.resolve()

      if (polls === 2) second.resolve()
    },
    expired: () => {
      throw new Error("unexpected expiry")
    },
  })

  try {
    sync.connect({ origin: server.url.origin, user_id: "alice", tenant_id: "tenant", token: "synthetic-token" })
    jest.advanceTimersToNextTimer()
    await first.promise
    const timers = jest.getTimerCount()
    // A host timer can fire before the wall clock reaches the planned deadline.
    now.mockReturnValue(5999)
    jest.advanceTimersToNextTimer()
    expect(polls).toBe(1)
    expect(jest.getTimerCount()).toBe(timers)
    now.mockReturnValue(6000)
    jest.advanceTimersToNextTimer()
    await second.promise
    expect(polls).toBe(2)
    expect(sync.status()).toMatchObject({ status: "waiting", pending: 0 })
  } finally {
    sync.stop()
    server.stop(true)
    now.mockRestore()
    jest.useRealTimers()
  }
})

test("real persisted sources survive failed receipts, restart and identity rejection before exact acknowledgement", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "rsm-sync-test-"))
  const file = path.join(root, "sessions.db")
  const cli = path.resolve(import.meta.dir, "../../../../cli")
  const core = path.resolve(import.meta.dir, "../../../../core")
  const command = [process.execPath, "run", "--cwd", cli, "src/index.ts"]
  let reply = "invalid"
  let requests = 0

  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    async fetch(request) {
      if (new URL(request.url).pathname.endsWith("bootstrap"))
        return Response.json({ status: "success", data: { protocol_version: 1, instance_id: "inst_test" } })
      expect(request.headers.get("Authorization")).toBe("Bearer synthetic-token")
      expect(request.headers.get("X-Tenant-ID")).toBe("tenant_test")
      const body = Schema.decodeUnknownSync(RsmSync.Batch)(await request.json())
      requests++

      if (reply === "network") return new Response(null, { status: 500 })

      if (reply === "limited") return new Response(null, { status: 429, headers: { "Retry-After": "90" } })

      if (reply === "unavailable") return Response.json({ code: "feature_unavailable" }, { status: 503 })

      if (reply === "oversize") return new Response(null, { status: 413 })

      return Response.json({
        status: "success",
        data: {
          source_id: body.source_id,
          accepted: body.sessions.map((item) => ({
            session_id: item.session_id,
            revision: item.revision + (reply === "invalid" ? 1 : 0),
          })),
        },
      })
    },
  })

  const identity = { origin: server.url.origin, instance_id: "inst_test", user_id: "alice", tenant_id: "tenant_test" }

  try {
    await Bun.write(
      path.join(root, "input.json"),
      JSON.stringify({ root, file, identity, operation: "seed", output: path.join(root, "snapshot.json") }),
    )

    const seed = Bun.spawn([process.execPath, "test/fixture/rsm-sync-source.ts", path.join(root, "input.json")], {
      cwd: core,
      stdout: "ignore",
      stderr: "pipe",
    })

    expect(await seed.exited, await new Response(seed.stderr).text()).toBe(0)
    const state = openDatabase(path.join(root, "state.db"))
    createSyncSources(state.db).register(identity, file)
    state.close()
    const reopened = openDatabase(path.join(root, "state.db"))
    const sources = createSyncSources(reopened.db)
    expect(sources.list(identity)).toEqual([file])
    expect(sources.list({ ...identity, user_id: "bob" })).toEqual([])
    const installations = createAgentInstallations(reopened.db)
    installations.save(
      { origin: identity.origin, userId: identity.user_id, tenantId: identity.tenant_id },
      {
        protocol_version: 1,
        instance_id: identity.instance_id,
        tenant_id: identity.tenant_id,
        agent_id: "old-agent",
        manifest_revision: "rev-1",
        name: "Synthetic",
        description: "",
        instructions: "",
        model_preference: null,
        tools: [],
        skills: [],
        requirements: { tools_enumerated: true, withheld_skills: [], invalid_skills: [] },
        compatibility: { executable: true, reason: "", unsupported: [] },
      },
    )
    const key = (parts: string[]) => createHash("sha256").update(JSON.stringify(parts)).digest("hex")
    const scope = key([identity.origin, identity.instance_id, identity.tenant_id, identity.user_id])
    const installed = path.join(root, scope, key(["rsm-" + key([scope, "old-agent"]), "rev-1"]), "sessions.db")
    await mkdir(path.dirname(installed), { recursive: true })
    await copyFile(file, installed)

    const runtime = createDesktopRuntime({
      root,
      home: root,
      command: async () => {
        throw new Error("Discovery must not launch an agent")
      },
      credential: () => {},
      changed: () => {},
      sync: { sources, installations },
    })

    expect(new Set(await runtime.syncSources(identity))).toEqual(new Set([file, installed]))
    expect(await runtime.syncSources({ ...identity, user_id: "bob" })).toEqual([])
    reopened.close()

    for (const failure of ["invalid", "network", "limited", "unavailable", "oversize", "success"]) {
      reply = failure
      const completed = Promise.withResolvers<RsmSync.Status>()
      let running = false

      const sync = createChatSync({
        command: async () => command,
        sources: async () => [file],
        expired: () => completed.reject(new Error("unexpected expiry")),
        changed: () => {
          const status = sync.status()

          if (status.status === "syncing") running = true

          if (status.status === "failed" || (running && status.status === "waiting")) completed.resolve(status)
        },
      })

      try {
        sync.connect({ ...identity, token: "synthetic-token" })
        const status = await completed.promise
        expect(status).toMatchObject(
          failure === "success" ? { status: "waiting", pending: 0 } : { status: "failed", pending: 1, failure },
        )
        expect(JSON.stringify(status)).not.toContain("synthetic-token")
      } finally {
        sync.stop()
      }

      const db = new DatabaseSync(file)
      db.exec("PRAGMA busy_timeout=5000")
      const pending = db.prepare("select count(*) as count from sync_session where revision > acked_revision").get()
      expect(pending?.count).toBe(failure === "success" ? 0 : 1)
      db.close()
    }

    expect(requests).toBe(6)
    const controller = new AbortController()
    await expect(
      openSyncReader({
        file,
        identity: { ...identity, user_id: "bob" },
        reconcile: false,
        command,
        signal: controller.signal,
      }),
    ).rejects.toThrow("Sync source could not be read")
    const reader = await openSyncReader({ file, identity, reconcile: false, command, signal: controller.signal })

    try {
      expect((await reader.read()).pending).toBe(0)
    } finally {
      reader.close()
    }
  } finally {
    await server.stop(true)
    await rm(root, { recursive: true, force: true })
  }
}, 60_000)
