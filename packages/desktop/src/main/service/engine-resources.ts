import { randomUUID } from "node:crypto"
import { chmod, lstat, mkdir, readFile, rename, rm, writeFile } from "node:fs/promises"
import path from "node:path"
import { engineFiles } from "../../shared/engine-files"

const files = engineFiles(process.platform)

// The service can outlive the installed application. Keep its terminal binary and identity
// with the versioned engine so Windows can still replace the application during an update.
export async function stageCompanions(resources: string, directory: string) {
  for (const folder of [path.dirname(directory), directory]) {
    await mkdir(folder, { recursive: true, mode: 0o700 })
    const info = await lstat(folder)

    if (!info.isDirectory() || (process.getuid && info.uid !== process.getuid()))
      throw new Error(`Unsafe desktop engine directory: ${folder}`)

    if (process.platform !== "win32") await chmod(folder, 0o700)
  }

  // OPENCODE_PTY_BIN bypasses the embedded asset cache. Verify the complete signed bytes
  // against the installed copy on every resolve, including a reused version directory.
  for (const name of [files.pty, files.identity]) {
    const file = path.join(directory, name)
    const bytes = await readFile(path.join(resources, name))

    if (!bytes.length) throw new Error(`Empty desktop resource: ${name}`)

    const info = await lstat(file).catch((error: NodeJS.ErrnoException) => {
      if (error.code !== "ENOENT") throw error
    })

    if (info && (!info.isFile() || (process.getuid && info.uid !== process.getuid())))
      throw new Error(`Unsafe desktop resource: ${file}`)

    const mode = name === files.pty ? 0o700 : 0o600

    if (info && info.size === bytes.length && (await readFile(file)).equals(bytes)) {
      if (process.platform !== "win32" && (info.mode & 0o777) !== mode) await chmod(file, mode)
      continue
    }

    const temporary = `${file}.${randomUUID()}.tmp`

    try {
      await writeFile(temporary, bytes, { flag: "wx", mode })
      await rename(temporary, file)
    } finally {
      await rm(temporary, { force: true })
    }

    if (!(await readFile(file)).equals(bytes)) throw new Error(`Desktop resource mismatch: ${file}`)
  }
}

// Only a bundled command gets the desktop identity. Never edit a user's configuration,
// an existing session, or the environment of an already running server.
export function engineEnvironment(binary: string) {
  if (!path.isAbsolute(binary) || path.basename(binary) !== files.engine) return {}

  const directory = path.dirname(binary)

  return {
    ...(!process.env.OPENCODE_PTY_BIN && { OPENCODE_PTY_BIN: path.join(directory, files.pty) }),
    ...(process.env.OPENCODE_CONFIG_CONTENT === undefined && {
      OPENCODE_CONFIG_CONTENT: JSON.stringify({ instructions: [path.join(directory, files.identity)] }),
    }),
  }
}
