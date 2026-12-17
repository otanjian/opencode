import { createHash, randomUUID } from "node:crypto"
import { createReadStream } from "node:fs"
import { copyFile, lstat, mkdir, readFile, readdir, rename, rm, writeFile } from "node:fs/promises"
import { homedir } from "node:os"
import path from "node:path"
import { backup, DatabaseSync } from "node:sqlite"
import { Schema } from "effect"
import { migrateDatabase } from "./migration"

export const backupDirectory = "upgrade-backups"

const identity = /^[a-f0-9]{64}$/

const snapshot = /^\d{13}-[a-f0-9-]{36}$/

const enterprise = /^enterprise\/[a-f0-9]{64}\/(account|[a-f0-9]{64})\/sessions\.db$/

const settings = /^(opencode\.settings|default\.dat|opencode\.[^/\\]+\.dat)$/

const Metadata = Schema.fromJsonString(
  Schema.Struct({
    profile: Schema.String,
    version: Schema.String,
    files: Schema.Array(Schema.Struct({ name: Schema.String, sha256: Schema.String, origin: Schema.String })),
  }),
)

export function serviceDatabase() {
  if (process.env.OPENCODE_DB === ":memory:") return
  const data = process.env.XDG_DATA_HOME || path.join(homedir(), ".local", "share")

  return path.resolve(data, "opencode", process.env.OPENCODE_DB || "opencode.db")
}

function digest(value: string) {
  return createHash("sha256").update(path.resolve(value)).digest("hex")
}

async function checksum(file: string) {
  const hash = createHash("sha256")

  for await (const part of createReadStream(file)) hash.update(part)

  return hash.digest("hex")
}

async function exists(file: string) {
  const stat = await lstat(file).catch((error: NodeJS.ErrnoException) => {
    if (error.code !== "ENOENT") throw error
  })

  if (stat?.isSymbolicLink()) throw new Error("Upgrade data must not be a symbolic link")

  return !!stat
}

async function entries(dir: string) {
  if (!(await exists(dir))) return []

  return readdir(dir, { withFileTypes: true })
}

// Never traverse projects, plugin checkouts or a workspace. Only the desktop's own hashed identity layout is valid.
async function sources(root: string, service?: string) {
  const files = (await entries(root)).filter((item) => settings.test(item.name)).map((item) => item.name)

  if (await exists(path.join(root, "drafts.sqlite"))) files.push("drafts.sqlite")

  if (service && (await exists(service))) files.push("opencode.db")
  const parent = path.join(root, "enterprise")

  for (const owner of await entries(parent)) {
    if (!identity.test(owner.name)) continue
    const scope = path.join(parent, owner.name)

    for (const child of await entries(scope)) {
      if (child.name !== "account" && !identity.test(child.name)) continue
      const name = `enterprise/${owner.name}/${child.name}/sessions.db`

      if ((await exists(path.join(scope, child.name))) && (await exists(path.join(root, name)))) files.push(name)
    }
  }

  return files
}

function location(root: string, name: string, service?: string) {
  if (name === "opencode.db" && service) return service

  if (name === "drafts.sqlite" || settings.test(name) || enterprise.test(name)) return path.join(root, name)
  throw new Error("Unknown upgrade data location")
}

function check(file: string, migrate = false) {
  // A closed WAL database may need to recreate its shared-memory file even for a SELECT.
  const db = new DatabaseSync(file)

  try {
    if (!migrate) db.exec("PRAGMA query_only=ON")

    if (migrate) migrateDatabase(db)

    if (db.prepare("PRAGMA quick_check").get()?.quick_check !== "ok") throw new Error("SQLite integrity check failed")
  } finally {
    db.close()
  }
}

async function write(dir: string, key: string, value: string) {
  const temp = path.join(dir, key + ".tmp")
  await writeFile(temp, value, { mode: 0o600 })
  await rename(temp, path.join(dir, key))
}

async function read(dir: string, key: string) {
  const file = path.join(dir, key)

  return (await exists(file)) ? readFile(file, "utf8") : undefined
}

/** SQLite's online backup includes committed WAL pages without copying live -wal or -shm files. */
export async function prepareUpgrade(root: string, version: string, service?: string) {
  const dir = path.join(root, backupDirectory)
  const id = `${Date.now()}-${randomUUID()}`
  const staging = path.join(dir, "." + id)
  await mkdir(staging, { recursive: true, mode: 0o700 })

  try {
    const files = []

    for (const name of await sources(root, service)) {
      const source = location(root, name, service)
      const dest = path.join(staging, name)

      if (!(await exists(source))) throw new Error("Upgrade data disappeared")
      await mkdir(path.dirname(dest), { recursive: true, mode: 0o700 })

      if (settings.test(name)) await copyFile(source, dest)
      else {
        // The snapshot prefix and both enterprise hashes exceed SQLite's Windows path limit.
        // Validate at a short path, then let the filesystem preserve the original archive layout.
        const temp = path.join(staging, `${files.length}.db`)
        const db = new DatabaseSync(source)

        try {
          db.exec("PRAGMA query_only=ON")
          await backup(db, temp)
        } finally {
          db.close()
        }

        check(temp)
        await rename(temp, dest)
      }

      files.push({ name, sha256: await checksum(dest), origin: digest(source) })
    }

    await write(staging, "manifest.json", JSON.stringify({ profile: digest(root), version, files }))
    await rename(staging, path.join(dir, id))
    await write(dir, "pending", id)

    return id
  } finally {
    await rm(staging, { force: true, recursive: true })
  }
}

export async function cancelUpgrade(root: string) {
  await rm(path.join(root, backupDirectory, "pending"), { force: true })
}

async function manifest(root: string, id: string) {
  if (!snapshot.test(id)) throw new Error("Invalid backup id")
  const dir = path.join(root, backupDirectory, id)

  if (!(await exists(dir))) throw new Error("Missing upgrade backup")
  const data = Schema.decodeUnknownSync(Metadata)(await readFile(path.join(dir, "manifest.json"), "utf8"))

  if (data.profile !== digest(root)) throw new Error("Backup belongs to another profile")

  return data
}

/** Must run before the preload snapshot, which can itself run migrations. Failed attempts retain the original snapshot. */
export async function openUpgrade(root: string, version: string, service?: string) {
  const dir = path.join(root, backupDirectory)

  if (!(await exists(dir))) await mkdir(dir, { recursive: true, mode: 0o700 })
  const previous = await read(dir, "version")
  const pending = await read(dir, "pending")

  if (previous === version) {
    if (pending) await cancelUpgrade(root)

    return
  }

  const files = await sources(root, service)
  const id = pending ?? (files.length ? await prepareUpgrade(root, previous ?? "legacy", service) : undefined)

  if (id) {
    const saved = await manifest(root, id)

    for (const file of saved.files) {
      if (settings.test(file.name)) continue
      const source = location(root, file.name, service)

      if (digest(source) !== file.origin || !files.includes(file.name)) throw new Error("Missing original database")
    }
  }

  for (const name of files) {
    if (!settings.test(name)) check(location(root, name, service), name === "drafts.sqlite")
  }

  await write(dir, "version", version)
  await cancelUpgrade(root)
  // Prune only completed snapshots after successful startup. Failed migrations keep their recovery point.
  const history = (await entries(dir)).filter((item) => item.isDirectory() && snapshot.test(item.name))

  const older = history
    .map((item) => item.name)
    .sort()
    .reverse()
    .slice(2)

  for (const entry of older) await rm(path.join(dir, entry), { recursive: true, force: true })
}

/** Offline recovery of one selected file. The caller must stop the desktop and any writers first. */
export async function restoreUpgrade(root: string, id: string, name: string, service?: string) {
  const data = await manifest(root, id)
  const entry = data.files.find((item) => item.name === name)
  const dest = location(root, name, service)

  if (!entry || entry.origin !== digest(dest)) throw new Error("Backup belongs to another database")
  const saved = path.join(root, backupDirectory, id, name)

  if ((await checksum(saved)) !== entry.sha256) throw new Error("Backup checksum failed")

  const parts = name.split("/").slice(0, -1)

  for (const index of parts.keys()) {
    if (!(await exists(path.join(root, ...parts.slice(0, index + 1))))) throw new Error("Missing original identity")
  }

  const stage = enterprise.test(name)
    ? path.join(root, backupDirectory, ".restore-" + randomUUID())
    : dest + ".restore-" + randomUUID()

  const failed = dest + ".failed-" + randomUUID()
  const moved: string[] = []

  try {
    await copyFile(saved, stage)

    if (!settings.test(name)) check(stage)

    for (const suffix of settings.test(name) ? [""] : ["", "-wal", "-shm", "-journal"]) {
      if (!(await exists(dest + suffix))) continue
      await rename(dest + suffix, failed + suffix)
      moved.push(suffix)
    }

    await rename(stage, dest)
  } catch (error) {
    for (const suffix of moved.reverse()) await rename(failed + suffix, dest + suffix)
    throw error
  } finally {
    await rm(stage, { force: true })
  }

  return failed
}
