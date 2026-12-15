#!/usr/bin/env bun
import path from "node:path"
import { parseArgs } from "node:util"
import { Schema } from "effect"
import { releaseRepo, releaseRoot, releaseServer, updateVersion } from "@opencode/util/desktop-update"
import { checkPromotion, releasePlan } from "./release-assets"

const { values } = parseArgs({
  options: {
    version: { type: "string" },
    upload: { type: "boolean" },
    activate: { type: "string" },
    from: { type: "string" },
    verify: { type: "boolean" },
    git: { type: "boolean" },
  },
})

const version = values.version

if (!version || (!updateVersion("prod", version) && !updateVersion("beta", version)))
  throw new Error("Pass --version X.Y.Z or X.Y.Z-beta.N")

if (
  [values.upload, values.activate, values.verify].filter(Boolean).length > 1 ||
  (values.activate !== undefined && (!["mac", "win"].includes(values.activate) || !values.from))
)
  throw new Error("Choose --upload, --verify or --activate mac|win --from VERSION|none")

const dir = path.resolve(import.meta.dir, "../../../dist/rdai", version)

const plans = []

for (const os of ["mac", "win"] as const) {
  if (values.activate && values.activate !== os) continue
  const folder = path.join(dir, os)

  if (await Bun.file(path.join(folder, "release.json")).exists()) plans.push(await releasePlan(folder, version, os))
}

const first = plans[0]

if (!first || plans.some((p) => p.feed !== first.feed || p.preview !== first.preview))
  throw new Error("Missing or incompatible platform builds")

const tag = "v" + version

const assets = plans.flatMap((plan) => plan.assets)

console.log(
  tag,
  first.feed,
  plans.flatMap((p) => p.targets),
  assets.length,
  "verified local assets",
)

if (!values.upload && !values.activate && !values.verify) process.exit(0)

const api = `${releaseServer}/api/v1/repos/${releaseRepo}/releases`

const tls = { ca: await Bun.file(path.join(import.meta.dir, "gitea-183.pem")).text() }

const Asset = Schema.Struct({ id: Schema.Int, name: Schema.String, size: Schema.Int })

const decodeAsset = Schema.decodeUnknownSync(Asset)

const decodeRelease = Schema.decodeUnknownSync(
  Schema.Struct({
    id: Schema.Int,
    tag_name: Schema.String,
    body: Schema.String,
    draft: Schema.Boolean,
    prerelease: Schema.Literal(true),
    assets: Schema.Array(Asset),
  }),
)

type Release = ReturnType<typeof decodeRelease>

type Upload = (typeof assets)[number]

const auth = values.verify ? undefined : authorization()

function authorization() {
  if (values.git) {
    const git = Bun.spawnSync(["git", "credential", "fill"], {
      stdin: Buffer.from(`url=${releaseServer}/${releaseRepo}.git\n\n`),
      env: { ...process.env, GIT_TERMINAL_PROMPT: "0", GCM_INTERACTIVE: "never" },
    })

    const data = git.stdout.toString()
    const user = /^username=(.+)$/m.exec(data)?.[1]
    const secret = /^password=(.+)$/m.exec(data)?.[1]

    if (!git.success || !user || !secret) throw new Error("No Git credential available for Gitea")

    return "Basic " + Buffer.from(user + ":" + secret).toString("base64")
  }

  if (!process.env.RDAI_GITEA_TOKEN) throw new Error("Set RDAI_GITEA_TOKEN or choose --git")

  return "token " + process.env.RDAI_GITEA_TOKEN
}

type RequestData =
  | FormData
  | { name: string }
  | { draft: false; prerelease: true }
  | { tag_name: string; name: string; body?: string; draft: true; prerelease: true; target_commitish: string }

async function request(suffix: string, method = "GET", data?: RequestData) {
  const headers = new Headers({ Accept: "application/json" })

  if (auth) headers.set("Authorization", auth)

  if (data && !(data instanceof FormData)) headers.set("Content-Type", "application/json")

  const response = await fetch(api + suffix, {
    tls,
    method,
    headers,
    redirect: "error",
    body: data instanceof FormData ? data : JSON.stringify(data),
    signal: AbortSignal.timeout(data instanceof FormData ? 1_800_000 : 60_000),
  })

  if (response.status === 404 && method === "GET") return

  if (!response.ok) throw new Error(`Gitea ${method} ${suffix} failed (${response.status})`)

  return response.json()
}

async function release(name: string, create?: string) {
  const current = await request("/tags/" + name)

  if (!current && !create) throw new Error("Missing Gitea prerelease: " + name)

  const result = decodeRelease(
    current ??
      (await request("", "POST", {
        tag_name: name,
        name: "RDAI Desktop · " + name,
        body: create,
        draft: true,
        prerelease: true,
        target_commitish: "main",
      })),
  )

  if (result.tag_name !== name) throw new Error("Unexpected release tag")

  return result
}

async function upload(target: Release, asset: Upload) {
  const current = target.assets.find((a) => a.name === asset.name)
  const data = new FormData()
  data.append("attachment", asset.body, asset.name)

  const file =
    current ?? decodeAsset(await request(`/${target.id}/assets?name=${encodeURIComponent(asset.name)}`, "POST", data))

  if (file.size !== asset.body.size || file.name !== asset.name) throw new Error("Asset conflict: " + asset.name)
  console.log(current ? "Found" : "Uploaded", asset.name, file.size)

  return file
}

async function publish(target: Release) {
  if (!target.draft) return
  const result = decodeRelease(await request("/" + target.id, "PATCH", { draft: false, prerelease: true }))

  if (result.draft) throw new Error("Gitea release still in draft")
}

// Use the same anonymous download path as the desktop. No Gitea credentials go to these URLs.
async function verify(url: string, file: Bun.BunFile) {
  const range = /\.(zip|exe|dmg)$/.test(url)
  const size = range ? Math.min(65536, file.size) : file.size

  const response = await fetch(url, {
    tls,
    redirect: "error",
    signal: AbortSignal.timeout(60_000),
    headers: range ? { Range: `bytes=0-${size - 1}` } : undefined,
  })

  if (
    response.status !== (range ? 206 : 200) ||
    (range && response.headers.get("content-range") !== `bytes 0-${size - 1}/${file.size}`)
  ) {
    await response.body?.cancel()
    throw new Error("Unexpected HTTP response for " + url)
  }

  if (!Buffer.from(await response.arrayBuffer()).equals(await file.slice(0, size).bytes()))
    throw new Error("Asset mismatch: " + url)
  console.log("Verified", response.status, path.basename(url))
}

const description =
  (first.preview ? "RDAI Beta · Test signature only" : "RDAI Desktop") + "\n\n" + first.manifest.releaseNotes

const build = await release(tag, values.upload ? description : undefined)

if (values.upload && build.draft) {
  if (build.body.trim() !== description.trim() || build.assets.some((a) => !assets.some((f) => f.name === a.name)))
    throw new Error("Existing draft belongs to another release")

  for (const asset of assets) await upload(build, asset)
  await publish(build)
}

if (build.draft && !values.upload) throw new Error("Publish the version assets first")

for (const asset of assets) await verify(releaseRoot + "/" + tag + "/" + asset.name, asset.body)

if (values.activate && values.from) {
  const previous = values.from
  checkPromotion(first.channel, previous, version)
  const feed = await release(first.feed, previous === "none" ? "RDAI Desktop update manifests" : undefined)
  const file = first.file
  const latest = feed.assets.find((a) => a.name === file)
  const priorName = "prior-" + previous + "-" + file
  const prior = feed.assets.find((a) => a.name === priorName)
  const url = first.url + file

  const rename = async (id: number, name: string) => {
    const result = decodeAsset(await request(`/${feed.id}/assets/${id}`, "PATCH", { name }))

    if (result.name !== name) throw new Error("Gitea did not rename " + name)
  }

  if (latest && !feed.draft) {
    const response = await fetch(url, { tls, redirect: "error", signal: AbortSignal.timeout(30_000) })

    if (!response.ok) throw new Error("Cannot verify current feed")
    const current = Schema.decodeUnknownSync(Schema.Struct({ version: Schema.String }))(await response.json())

    if (current.version === version) {
      await verify(url, first.manifestFile)
      process.exit(0)
    }

    if (previous !== current.version || prior) throw new Error("The live manifest has changed")
  } else if ((previous !== "none" && !prior) || (latest && previous !== "none"))
    throw new Error("Expected previous manifest is missing")

  if (feed.draft) {
    await upload(feed, { name: file, body: first.manifestFile })
    await publish(feed)
  } else {
    const candidate = "candidate-" + version + "-" + file
    const next = await upload(feed, { name: candidate, body: first.manifestFile })
    await verify(first.url + candidate, first.manifestFile)

    if (latest) await rename(latest.id, priorName)

    try {
      await rename(next.id, file)
    } catch (error) {
      // Re-read after a lost PATCH response before attempting to restore the previous name.
      const live = await release(first.feed)
      const old = latest ?? prior

      if (old && !live.assets.some((a) => a.name === file)) await rename(old.id, file)
      throw error
    }
  }

  await verify(url, first.manifestFile)
  console.log("Activated", url, version)
}
