import { createHash } from "node:crypto"
import { existsSync } from "node:fs"
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises"
import path from "node:path"
import { Option, Schema } from "effect"
import { releaseServer } from "@opencode/util/desktop-update"
import { verifySapBuild } from "@opencode/util/desktop-signature"
import { rsmDefaultOrigin, type RsmSapIssue } from "../../shared/ipc-rpc/rsm"

const manifest = Schema.decodeUnknownOption(
  Schema.fromJsonString(
    Schema.Struct({
      builds: Schema.Array(
        Schema.Struct({
          target: Schema.Literals(["darwin-arm64", "darwin-x64", "win-x64"]),
          version: Schema.String.check(Schema.isPattern(/^\d+\.\d+\.\d+$/)),
          size: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 192 * 1024 * 1024 })),
          sha512: Schema.String.check(Schema.isPattern(/^[\da-f]{128}$/)),
          signature: Schema.String,
        }),
      ),
    }),
  ),
)

export class SapFailure extends Error {
  constructor(readonly issue: RsmSapIssue) {
    super(issue)
  }
}

export type SapFetch = (url: string, init: RequestInit) => Promise<Response>

export const sapEndpoint = new URL("/api/desktop/components/sap-mcp/", releaseServer)

export function sapSource(origin: string, token: string, request: SapFetch) {
  return async (relative: string, signal: AbortSignal) => {
    const url = new URL(relative, sapEndpoint)

    if (origin !== rsmDefaultOrigin || !url.href.startsWith(sapEndpoint.href)) throw new SapFailure("source")

    const response = await request(url.href, {
      signal,
      cache: "no-store",
      credentials: "omit",
      redirect: "error",
      headers: { Authorization: "Bearer " + token },
    }).catch(() => {
      throw new SapFailure("network")
    })

    if (response.status === 401) throw new SapFailure("expired")

    if (response.status === 403) throw new SapFailure("denied")

    if (response.status !== 200 || !response.body || response.redirected) throw new SapFailure("network")

    return response.body
  }
}

export function binaries(root: string, windows = process.platform === "win32") {
  return {
    node: path.join(root, windows ? "bin/node.exe" : "bin/node"),
    erpl: path.join(root, windows ? "bin/erpl-adt.exe" : "bin/erpl-adt"),
    python: path.join(root, windows ? "py/python.exe" : "py/bin/python3.12"),
  }
}

export function managedReady(root: string) {
  return [
    ...Object.values(binaries(root)),
    path.join(root, "sap-connect/sap-abap/src/index.mjs"),
    path.join(root, "sap-connect/sap-abap/tools-catalog.json"),
    path.join(root, "sap-connect/sap-pyrfc/sap_pyrfc_mcp/__main__.py"),
    path.join(root, "site/mcp/__init__.py"),
    path.join(root, "site/uvicorn/__init__.py"),
  ].every((file) => existsSync(file))
}

async function bytes(stream: ReadableStream<Uint8Array>, limit: number) {
  const data = Buffer.alloc(limit)
  const reader = stream.getReader()
  let offset = 0

  for (;;) {
    const chunk = await reader.read().catch(() => {
      throw new SapFailure("network")
    })

    if (chunk.done) return data.subarray(0, offset)

    if (chunk.value.length > limit - offset) {
      await reader.cancel()
      throw new SapFailure("integrity")
    }

    data.set(chunk.value, offset)
    offset += chunk.value.length
  }
}

export async function installSap(home: string, source: ReturnType<typeof sapSource>, signal: AbortSignal) {
  const timeout = AbortSignal.any([signal, AbortSignal.timeout(10 * 60_000)])
  const raw = await bytes(await source("manifest", timeout), 65536)
  const feed = Option.getOrUndefined(manifest(raw.toString("utf8")))

  if (!feed) throw new SapFailure("integrity")
  const target = (process.platform === "win32" ? "win" : process.platform) + "-" + process.arch
  const selected = feed.builds.filter((item) => item.target === target)
  const build = selected[0]

  if (!build) throw new SapFailure("platform")

  if (selected.length !== 1 || !verifySapBuild(build)) throw new SapFailure("integrity")
  const params = new URLSearchParams({ target, version: build.version })
  const archive = await bytes(await source("download?" + params, timeout), build.size)

  if (archive.length !== build.size || createHash("sha512").update(archive).digest("hex") !== build.sha512)
    throw new SapFailure("integrity")

  timeout.throwIfAborted()
  await mkdir(home, { recursive: true, mode: 0o700 })
  // The settings pointer is committed by the caller only after a complete extraction.
  const root = await mkdtemp(path.join(home, "sap-"))

  try {
    await extractSap(archive, root, timeout)

    if (!managedReady(root)) throw new SapFailure("integrity")
    timeout.throwIfAborted()

    return { name: path.basename(root), version: build.version }
  } catch (error) {
    await rm(root, { recursive: true, force: true })
    throw error
  }
}

export async function extractSap(archive: Uint8Array, root: string, signal: AbortSignal) {
  const { ZipReader, Uint8ArrayReader, Uint8ArrayWriter } = await import("@zip.js/zip.js")

  const zip = new ZipReader(
    new Uint8ArrayReader(new Uint8Array(archive.buffer, archive.byteOffset, archive.byteLength)),
    { useWebWorkers: false },
  )

  const executables = new Set(Object.values(binaries(root)))
  let total = 0

  try {
    const entries = await zip.getEntries()

    if (entries.length > 10000) throw new SapFailure("integrity")

    for (const entry of entries) {
      signal.throwIfAborted()
      total += entry.uncompressedSize
      const parts = entry.filename.split("/")

      if (
        !entry.getData ||
        entry.directory ||
        entry.encrypted ||
        entry.externalFileAttributes >>> 28 === 10 ||
        parts.some((part) => !part || /[\\:\0]|[. ]$/.test(part)) ||
        total > 512 * 1024 * 1024 ||
        entry.uncompressedSize > 160 * 1024 * 1024
      )
        throw new SapFailure("integrity")
      const file = path.join(root, ...parts)
      await mkdir(path.dirname(file), { recursive: true })
      const data = await entry.getData(new Uint8ArrayWriter(), { checkSignature: true, signal })
      await writeFile(file, data, { mode: executables.has(file) ? 0o700 : 0o600, flag: "wx" })
    }
  } finally {
    await zip.close()
  }
}
