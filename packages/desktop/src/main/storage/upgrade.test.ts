import { afterEach, expect, test } from "bun:test"
import { copyFile, cp, mkdir, mkdtemp, readFile, readdir, rm, symlink, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"
import { DatabaseSync } from "node:sqlite"
import { openDatabase } from "./database"
import { backupDirectory, openUpgrade, prepareUpgrade, restoreUpgrade } from "./upgrade"

const roots = new Set<string>()

async function profile() {
  const root = await mkdtemp(path.join(tmpdir(), "rdai-upgrade-"))
  roots.add(root)

  return root
}

afterEach(async () => {
  for (const root of roots) await rm(root, { recursive: true, force: true })
  roots.clear()
})

const account = `enterprise/${"a".repeat(64)}/account/sessions.db`

const agent = `enterprise/${"b".repeat(64)}/${"c".repeat(64)}/sessions.db`

async function sessions(file: string, value: string) {
  await mkdir(path.dirname(file), { recursive: true })
  const db = new DatabaseSync(file)
  db.exec("PRAGMA journal_mode=WAL; PRAGMA wal_autocheckpoint=0; CREATE TABLE session (value TEXT, synced INTEGER)")
  db.prepare("INSERT INTO session VALUES (?, 0)").run(value)

  return db
}

function rows(file: string, sql: string) {
  const db = new DatabaseSync(file)

  try {
    return db.prepare(sql).all()
  } finally {
    db.close()
  }
}

test("preserves committed WAL entries, draft attachments, encrypted settings, tenant installs and unsynced sessions", async () => {
  const root = await profile()
  const service = path.join(root, "shared.db")
  await openUpgrade(root, "0.0.2", service)
  const file = path.join(root, "drafts.sqlite")
  const desktop = openDatabase(file)
  desktop.db.$client.exec(`
    INSERT INTO document VALUES ('draft', '{"blob":{"id":"abc"}}');
    INSERT INTO blob VALUES ('abc', x'010203', 42);
    INSERT INTO state VALUES ('rsm-sap','config','{"enabled":true,"passwordCipher":"safe:encrypted"}',42);
    INSERT INTO state VALUES ('rsm-sap','component','{"name":"sap-Abc123","version":"1.0.0"}',42);
    INSERT INTO rsm_agent_install (origin, user_id, tenant_id, agent_id, revision) VALUES ('origin','user','tenant','agent','version');
  `)
  await writeFile(path.join(root, "opencode.settings"), '{"keepServiceRunning":false}')

  const connections = await Promise.all([
    sessions(service, "service"),
    sessions(path.join(root, account), "account"),
    sessions(path.join(root, agent), "agent"),
    sessions(path.join(root, path.dirname(agent), "workspace", "sessions.db"), "unrelated"),
  ])

  const component = path.join(root, "components", "sap-Abc123", "site")
  await mkdir(component, { recursive: true })
  await writeFile(path.join(component, "module.py"), "existing")
  const id = await prepareUpgrade(root, "0.0.2", service)
  connections.forEach((db) => db.close())
  desktop.close()
  const base = path.join(root, backupDirectory, id)
  const saved = path.join(base, "drafts.sqlite")

  for (const table of ["document", "blob", "state", "rsm_agent_install"])
    expect(rows(saved, `SELECT * FROM ${table}`)).toEqual(rows(file, `SELECT * FROM ${table}`))

  for (const [name, value] of [
    [account, "account"],
    [agent, "agent"],
    ["opencode.db", "service"],
  ]) {
    // Windows SQLite cannot open the nested agent snapshot directly.
    const copy = path.join(root, value + ".db")
    await copyFile(path.join(base, name), copy)
    expect(rows(copy, "SELECT * FROM session")).toEqual([{ value, synced: 0 }])
  }

  expect(await readdir(path.join(base, path.dirname(agent)))).toEqual(["sessions.db"])
  expect(await readFile(path.join(base, "opencode.settings"), "utf8")).toBe('{"keepServiceRunning":false}')
  await openUpgrade(root, "0.0.3", service)
  await openUpgrade(root, "0.0.3", service)
  expect((await readdir(path.dirname(base))).sort()).toEqual([id, "version"])
  expect(await readdir(base)).not.toContain("components")
  expect(await readFile(path.join(component, "module.py"), "utf8")).toBe("existing")
  expect(rows(file, "SELECT * FROM state")).toEqual(rows(saved, "SELECT * FROM state"))
})

test("first manual upgrade protects a pre-journal database before the early window migration and keeps two snapshots", async () => {
  const root = await profile()
  const db = new DatabaseSync(path.join(root, "drafts.sqlite"))
  db.exec(
    "CREATE TABLE document(key TEXT PRIMARY KEY, value TEXT NOT NULL); CREATE TABLE blob(id TEXT PRIMARY KEY, data BLOB NOT NULL); INSERT INTO document VALUES ('key','before')",
  )
  db.close()
  const dir = path.join(root, backupDirectory)
  await openUpgrade(root, "0.0.3")
  const first = (await readdir(dir)).find((file) => file !== "version")!
  const migrated = "SELECT name FROM sqlite_master WHERE name = 'rsm_agent_install'"
  expect(rows(path.join(dir, first, "drafts.sqlite"), migrated)).toHaveLength(0)
  expect(rows(path.join(root, "drafts.sqlite"), migrated)).toHaveLength(1)
  await openUpgrade(root, "0.0.5")
  await openUpgrade(root, "0.0.6")
  expect(await readdir(dir)).toHaveLength(3)
  expect(await readdir(dir)).not.toContain(first)
})

test.each([account, agent])("retains a verified recovery copy and the damaged original for %s", async (name) => {
  const root = path.join(await profile(), "cn.com.rsmxm.rongdaai")
  const file = path.join(root, name)
  const db = await sessions(file, "keep")
  db.close()
  const id = await prepareUpgrade(root, "0.0.3")
  await rm(file)
  await expect(openUpgrade(root, "0.0.4")).rejects.toThrow("Missing original")
  await writeFile(file, "corrupt")
  await expect(openUpgrade(root, "0.0.4")).rejects.toThrow()
  const failed = await restoreUpgrade(root, id, name)
  expect(await readFile(failed, "utf8")).toBe("corrupt")
  await openUpgrade(root, "0.0.4")
  expect(rows(file, "SELECT value FROM session")).toEqual([{ value: "keep" }])
  await writeFile(path.join(root, backupDirectory, id, name), "damaged backup")
  await expect(restoreUpgrade(root, id, name)).rejects.toThrow("checksum")
  expect(rows(file, "SELECT value FROM session")).toEqual([{ value: "keep" }])
})

test("a migration failure keeps the unmigrated snapshot and never retries into an empty profile", async () => {
  const root = await profile()
  const file = path.join(root, "drafts.sqlite")
  const db = await sessions(file, "old")
  db.close()
  const dir = path.join(root, backupDirectory)
  await expect(openUpgrade(root, "0.0.3")).rejects.toThrow("CLI database")
  const saved = await readdir(dir)
  await expect(openUpgrade(root, "0.0.3")).rejects.toThrow("CLI database")
  expect(await readdir(dir)).toEqual(saved)
  expect(saved).not.toContain("version")
  expect(rows(file, "SELECT value FROM session")).toEqual([{ value: "old" }])
})

test("recovery refuses another profile, a different service path, directory traversal or symlinked scopes", async () => {
  const root = await profile()
  const other = await profile()
  const service = path.join(root, "service.db")
  const db = await sessions(service, "mine")
  db.close()
  const id = await prepareUpgrade(root, "0.0.2", service)
  await cp(path.join(root, backupDirectory), path.join(other, backupDirectory), { recursive: true })
  await expect(restoreUpgrade(other, id, "opencode.db", service)).rejects.toThrow("another profile")
  await expect(restoreUpgrade(root, id, "opencode.db", path.join(other, "another.db"))).rejects.toThrow(
    "another database",
  )
  await expect(restoreUpgrade(root, "../" + id, "opencode.db", service)).rejects.toThrow("Invalid")
  await symlink(other, path.join(root, "enterprise"), "junction")
  await expect(prepareUpgrade(root, "0.0.2", service)).rejects.toThrow("symbolic link")
})
