#!/usr/bin/env bun
import path from "node:path"
import { parseArgs } from "node:util"
import { downloadManifest, releaseRoot, updateSource, updateVersion } from "@opencode/util/desktop-update"
import { checkPromotion, manualPlan, releasePlan } from "./release-assets"
import type { Request } from "./distribution/host"

const { values } = parseArgs({
  options: {
    version: { type: "string" },
    upload: { type: "boolean" },
    manual: { type: "boolean" },
    "app-signed": { type: "boolean" },
    website: { type: "boolean" },
    "remove-test": { type: "string" },
    activate: { type: "string" },
    from: { type: "string" },
    verify: { type: "boolean" },
    pause: { type: "string" },
    resume: { type: "string" },
    feed: { type: "string" },
  },
})

const version = values.version

if (!version || (!updateVersion("prod", version) && !updateVersion("beta", version)))
  throw new Error("Pass --version X.Y.Z or X.Y.Z-beta.N")

const platform = values.activate ?? values.pause ?? values.resume

const appSigned = !!values["app-signed"]

if (appSigned && (values.manual || values.feed || !updateVersion("prod", version)))
  throw new Error("App-signed updates require the stable feed")

if (
  [values.upload, values.activate, values.verify, values.pause, values.resume, values.website].filter(
    (v) => v !== undefined,
  ).length > 1 ||
  (platform !== undefined && !["mac", "win"].includes(platform)) ||
  (values["remove-test"] !== undefined && !values.website) ||
  (values.activate || values.website ? !values.from : values.from !== undefined) ||
  (values.feed !== undefined && !values.pause && !values.resume)
)
  throw new Error(
    "Choose --upload, --verify, --activate mac|win --from VERSION|none or --pause/--resume mac|win or --website --from VERSION",
  )

if (values.manual && (platform || values.feed || !updateVersion("prod", version)))
  throw new Error("Manual releases only support stable download publication")

const server = "rsm183"

const root = "D:/rdai/desktop"

const ssh = ["-o", "BatchMode=yes", "-o", "StrictHostKeyChecking=yes"]

const tls = { ca: await Bun.file(path.join(import.meta.dir, "desktop-183.pem")).text() }

const dir = path.resolve(import.meta.dir, "../../../dist/rdai", version, appSigned ? "app-signed" : "")

const manual = values.manual ? await manualPlan(path.join(dir, "manual"), version) : undefined

if (manual) {
  console.log(version, "manual", manual.assets.length, "verified local assets")

  if (values.upload) await upload(manual.assets, "rdai-stable-updates", "latest.yml", version)

  if (values.upload || values.verify || values.website) {
    for (const asset of manual.assets) await verify(`${releaseRoot}/${version}/${asset.name}`, asset.body)
  }

  if (!values.website) process.exit(0)
}

if (values.website && values.from) {
  if (!updateVersion("prod", version)) throw new Error("Only a stable release belongs on the website")

  if (values.from !== version) checkPromotion("prod", values.from, version)
  const url = downloadManifest

  const status = await remote({
    op: "website",
    version,
    from: values.from,
    removeTest: values["remove-test"],
    manual: manual && { notes: manual.notes, assets: manual.assets.map(describe) },
  })

  const origin = await fetch(url, { tls, redirect: "error", signal: AbortSignal.timeout(30_000) })

  const page = await fetch("http://183.251.94.94:9900/assets/desktop/releases.json", {
    redirect: "error",
    signal: AbortSignal.timeout(30_000),
  })

  const snapshot = await origin.text()

  if (
    !origin.ok ||
    !page.ok ||
    snapshot !== (await page.text()) ||
    JSON.parse(snapshot).releases[0].version !== version
  )
    throw new Error("Recheck the website and distribution manifests")
  console.log(status, url, version)
  process.exit(0)
}

if (values.pause || values.resume) {
  const channel = updateVersion("prod", version) ? "prod" : "beta"
  const feed = values.feed ?? (channel === "prod" ? "rdai-stable-updates" : "rdai-beta-updates")
  const file = platform === "mac" ? "latest-mac.yml" : "latest.yml"
  const url = updateSource(channel, feed) + file
  const action = values.pause ? "pause" : "resume"
  const status = await remote({ op: action, version, feed, file })
  const response = await fetch(url, { tls, redirect: "error", signal: AbortSignal.timeout(30_000) })

  if (values.pause ? response.status !== 503 : !response.ok || (await response.json()).version !== version)
    throw new Error("Check the live feed: " + url)
  console.log(status, url, version)
  process.exit(0)
}

const plans = []

for (const os of ["mac", "win"] as const) {
  if (platform && platform !== os) continue
  const folder = path.join(dir, os)

  if (await Bun.file(path.join(folder, "release.json")).exists())
    plans.push(await releasePlan(folder, version, os, appSigned))
}

const first = plans[0]

if (
  !first ||
  (appSigned && !platform && plans.length !== 2) ||
  plans.some(
    (p) =>
      p.feed !== first.feed || p.preview !== first.preview || p.manifest.releaseNotes !== first.manifest.releaseNotes,
  )
)
  throw new Error("Missing or incompatible platform builds")

const files = plans.flatMap((plan) => plan.assets)

console.log(
  version,
  first.feed,
  plans.flatMap((p) => p.targets),
  files.length,
  "verified local assets",
)

if (!values.upload && !values.activate && !values.verify) process.exit(0)

const artifacts = [...files, ...plans.map((p) => ({ name: p.file, body: p.manifestFile, sha256: p.manifestHash }))]

if (values.upload) await upload(artifacts, first.feed, first.file, version)

for (const asset of files) await verify(`${releaseRoot}/${version}/${asset.name}`, asset.body)

if (values.activate && values.from) {
  checkPromotion(first.channel, values.from, version)

  const status = await remote({
    version,
    feed: first.feed,
    file: first.file,
    assets: artifacts.map(describe),
    op: "activate",
    from: values.from,
  })

  const url = first.url + first.file

  if (status === "active") await verify(url, first.manifestFile)
  console.log(status, url, version)
}

type Asset = { name: string; body: Bun.BunFile; sha256: string }

function describe(asset: Asset) {
  return { name: asset.name, size: asset.body.size, sha256: asset.sha256 }
}

async function upload(artifacts: Asset[], feed: string, file: "latest.yml" | "latest-mac.yml", version: string) {
  const request = { version, feed, file, assets: artifacts.map(describe) }
  const stage = await remote({ ...request, op: "prepare" })

  if (stage !== "present") {
    if (!/^upload-[a-zA-Z0-9]{6}$/.test(stage)) throw new Error("Invalid staging directory")
    const sources = artifacts.map((a) => path.relative(dir, a.body.name!))

    const child = Bun.spawn(["scp", ...ssh, ...sources, server + ":" + root + "/staging/" + stage + "/"], {
      cwd: dir,
      stdout: "inherit",
      stderr: "inherit",
    })

    if ((await child.exited) !== 0) throw new Error("Upload interrupted in " + stage)
    console.log(await remote({ ...request, op: "commit", stage }))
  }
}

async function remote(input: Request) {
  const child = Bun.spawn(["ssh", ...ssh, server, "node", root + "/host.mjs"], {
    stdin: new Blob([JSON.stringify(input)]),
    stdout: "pipe",
    stderr: "inherit",
  })

  const out = await new Response(child.stdout).text()

  if ((await child.exited) !== 0) throw new Error("Remote release operation failed: " + input.op)

  return out.trim()
}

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
