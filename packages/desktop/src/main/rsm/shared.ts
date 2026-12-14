import { Option, Schema } from "effect"
import { createHash, randomUUID } from "node:crypto"
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises"
import path from "node:path"
import type { RsmAgentCatalog, RsmCatalogSkill, RsmCatalogTool } from "../../shared/ipc-rpc/rsm"
import { readCatalog, readPublicPackage, RuntimePackageError, type CatalogScope } from "./client"
import { installSkill } from "./packages"

export const keyOf = (parts: string[]) => createHash("sha256").update(JSON.stringify(parts)).digest("hex")

export function sharedPool(root: string, scope: CatalogScope & { instanceId: string }) {
  const identity = keyOf([scope.origin, scope.instanceId, scope.tenantId, scope.userId])
  const directory = path.join(root, identity, ".rdai")

  return {
    identity,
    skills: path.join(directory, "skills"),
    index: path.join(directory, "manifest.json"),
    tools: path.join(directory, "tools", "catalog.json"),
  }
}

export function publicSource(source: string | undefined, id: string) {
  if (source === "public_builtin" && id.startsWith("builtin:")) return source

  if (source === "shared" && id.startsWith("local:")) return source
}

type Pool = ReturnType<typeof sharedPool>

const decodeIndex = Schema.decodeUnknownOption(
  Schema.fromJsonString(Schema.Record(Schema.String, Schema.String.check(Schema.isPattern(/^sha256:[a-f0-9]{64}$/)))),
)

async function save(file: string, body: string, signal: AbortSignal) {
  const staging = file + "." + randomUUID()
  await mkdir(path.dirname(file), { recursive: true, mode: 0o700 })

  try {
    await writeFile(staging, body, { flag: "wx", mode: 0o600, signal })
    signal.throwIfAborted()
    await rename(staging, file)
  } finally {
    await rm(staging, { force: true })
  }
}

export async function syncCatalog(
  root: string,
  scope: CatalogScope,
  token: string,
  signal: AbortSignal,
): Promise<RsmAgentCatalog> {
  const { skills, tools } = await readCatalog(scope, token, signal)

  if (signal.aborted) return { status: "failed" }

  if (skills.status === "expired" || tools.status === "expired") return { status: "expired" }
  const pool = scope.instanceId ? sharedPool(root, { ...scope, instanceId: scope.instanceId }) : undefined
  const library = new Map<string, RsmCatalogSkill>()
  const directory = new Map<string, RsmCatalogTool>()

  for (const skill of skills.data?.skills ?? []) {
    const source = publicSource(skill.authorization_source, skill.resource_id)

    if (!source || skill.private || skill.layer === "user" || skill.layer === "private") continue
    library.set(skill.resource_id, {
      id: skill.resource_id,
      name: skill.display_name || skill.name,
      description: skill.description,
      source,
      state: skill.enabled ? "catalog-only" : "disabled",
    })
  }

  for (const tool of tools.data?.tools ?? []) {
    directory.set(tool.resource_id, {
      id: tool.resource_id,
      name: tool.name,
      description: tool.description,
      explicit: tool.requires_explicit_binding ?? false,
    })
  }

  const order = (a: { name: string }, b: { name: string }) => a.name.localeCompare(b.name)
  const toolItems = [...directory.values()].sort(order)
  const skillItems = [...library.values()].sort(order)
  const toolPage = { status: tools.status, items: toolItems }
  const skillPage = { status: skills.status, items: skillItems }

  if (!pool) return { status: "ready", skills: skillPage, tools: toolPage }

  if (tools.status === "ready" || tools.status === "forbidden") {
    await save(pool.tools, JSON.stringify(toolItems), signal).catch(() => {
      toolPage.status = "failed"
    })
  }

  if (skills.status === "ready" || skills.status === "forbidden") {
    const contents = await readFile(pool.index, "utf8").catch(() => "")
    const previous = Option.getOrUndefined(decodeIndex(contents))
    const installed = new Map<string, string>()
    // Bound the number of complete packages in memory independently of the size of the directory.

    for (let start = 0; start < skillItems.length; start += 3) {
      signal.throwIfAborted()

      const results = await Promise.all(
        skillItems.slice(start, start + 3).map(async (skill) => {
          if (skill.state === "disabled") return

          return syncSkill(pool, scope, token, signal, skill, previous?.[skill.id])
        }),
      )

      for (const [offset, result] of results.entries()) {
        if (!result) continue

        if (result.state === "expired") return { status: "expired" }
        const skill = skillItems[start + offset]
        skillItems[start + offset] = { ...skill, state: result.state }

        if (result.state === "synced") installed.set(skill.id, result.digest)
      }
    }

    await save(pool.index, JSON.stringify(Object.fromEntries(installed)), signal).catch(() => {
      skillPage.status = "failed"
    })
  }

  return signal.aborted ? { status: "failed" } : { status: "ready", skills: skillPage, tools: toolPage }
}

async function syncSkill(
  pool: Pool,
  scope: CatalogScope,
  token: string,
  signal: AbortSignal,
  skill: RsmCatalogSkill,
  known?: string,
) {
  try {
    const data = await readPublicPackage(scope, token, skill.id, signal, known)
    signal.throwIfAborted()
    await installSkill(
      pool.skills,
      {
        ...data,
        name: skill.name,
        description: skill.description,
        entrypoint: "SKILL.md",
        authorization_source: skill.source,
      },
      async () => {
        // Digest matches omit the bytes. The file verifier can still detect local damage.
        const pkg = data.entries ? data : await readPublicPackage(scope, token, skill.id, signal)

        if (!pkg.entries || pkg.digest !== data.digest)
          throw new Error("Enterprise skill changed while repairing cache")

        return { resources: pkg.resources, entries: pkg.entries }
      },
    )

    return { state: "synced", digest: data.digest } as const
  } catch (error) {
    if (error instanceof RuntimePackageError) {
      if (error.status === "expired") return { state: "expired" } as const

      if (["missing", "forbidden", "unavailable"].includes(error.status)) return { state: "catalog-only" } as const
    }

    return { state: "failed" } as const
  }
}
