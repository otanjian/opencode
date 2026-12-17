import { expect, test } from "bun:test"
import { createHash } from "node:crypto"
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"
import { createCatalog } from "./catalog"

const sha = (value: string) => "sha256:" + createHash("sha256").update(value).digest("hex")

test("public sync verifies complete packages, reuses digests, repairs corrupt bytes and retires revoked entries", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "rdai-library-"))
  const platform = process.platform === "win32" ? "win32" : "posix"
  const scope = { userId: "member", tenantId: "team", instanceId: "one" }

  const skill = {
    resource_id: "local:x",
    authorization_source: "shared",
    enabled: true,
    name: "x",
    description: "docs",
  }

  const received: string[] = []
  let value = "first"
  let bytes = 0
  let mode: "normal" | "refused" | "empty" | "wrong" | "expired" | "broken" = "normal"

  const service = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    async fetch(req) {
      const url = new URL(req.url)

      if (url.pathname === "/api/skills")
        return Response.json({ status: "success", skills: mode === "empty" ? [] : [skill] })

      if (url.pathname === "/api/tools") return Response.json({}, { status: 403 })

      if (url.pathname !== "/api/experimental/desktop-resources/skill-package")
        return new Response(null, { status: 404 })
      const request = await req.json()
      received.push(request.known_digest ?? "")

      if (mode === "refused" || mode === "expired") return Response.json({}, { status: mode === "refused" ? 403 : 401 })
      const file = { relative_path: "SKILL.md", digest: sha(value), size: Buffer.byteLength(value) }
      const digest = sha("SKILL.md\0" + file.digest + "\0" + file.size + "\x01")

      const data = {
        tenant_id: mode === "wrong" ? "other" : "team",
        instance_id: "one",
        resource_id: skill.resource_id,
        platform,
        digest,
        resources: [file],
      }

      if (request.known_digest === digest) return Response.json({ status: "success", data })
      bytes++
      const body_base64 = Buffer.from(mode === "broken" ? "tampered" : value).toString("base64")

      return Response.json({ status: "success", data: { ...data, entries: [{ ...file, body_base64 }] } })
    },
  })

  const controller = new AbortController()

  const catalog = createCatalog(
    {
      root,
      scope: { ...scope, origin: service.url.origin },
      token: "synthetic",
      signal: controller.signal,
    },
    () => {},
    () => controller.abort(),
  )

  const sync = () => catalog.sync(Promise.resolve(scope.instanceId))

  const synced = {
    status: "ready",
    skills: { status: "ready", items: [{ id: skill.resource_id, state: "synced" }] },
    tools: { status: "forbidden", items: [] },
  }

  try {
    expect(await sync()).toMatchObject(synced)

    const [file] = await Array.fromAsync(
      new Bun.Glob("*/.rdai/skills/*/SKILL.md").scan({ cwd: root, dot: true, absolute: true }),
    )

    expect(await readFile(file, "utf8")).toBe("first")
    const index = path.join(path.dirname(file), "..", "..", "manifest.json")
    expect(await readFile(index, "utf8")).toContain("local:x")
    expect(await sync()).toMatchObject(synced)
    expect(received).toEqual(["", expect.stringMatching(/^sha256:/)])
    expect(bytes).toBe(1)
    await writeFile(file, "edited")
    await writeFile(path.join(path.dirname(file), "notes.md"), "keep me")
    expect(await sync()).toMatchObject(synced)
    expect(await readFile(file, "utf8")).toBe("first")
    expect(bytes).toBe(2)
    expect(await Bun.file(path.join(path.dirname(file), "notes.md")).exists()).toBe(false)

    const backups = await Array.fromAsync(
      new Bun.Glob("*/.rdai/.recovery/*/notes.md").scan({ cwd: root, dot: true, absolute: true }),
    )

    expect(backups).toHaveLength(1)
    expect(await readFile(backups[0], "utf8")).toBe("keep me")
    value = "second"
    expect(await sync()).toMatchObject(synced)
    expect(bytes).toBe(3)
    expect(await readFile(index, "utf8")).not.toContain(path.basename(path.dirname(file)))
    mode = "refused"
    expect(await sync()).toMatchObject({ skills: { items: [{ state: "catalog-only" }] } })
    expect(await readFile(index, "utf8")).not.toContain("local:x")
    mode = "empty"
    expect(await sync()).toMatchObject({ skills: { status: "ready", items: [] } })

    for (const bad of ["wrong", "broken"] as const) {
      mode = bad
      value = bad
      expect(await sync()).toMatchObject({ skills: { items: [{ state: "failed" }] } })
      expect(await readFile(index, "utf8")).not.toContain("local:x")
    }

    mode = "expired"
    expect(await sync()).toEqual({ status: "expired" })
  } finally {
    controller.abort()
    service.stop(true)
    await rm(root, { recursive: true, force: true })
  }
})
