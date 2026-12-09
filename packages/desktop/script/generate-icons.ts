#!/usr/bin/env bun
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"
import { brandChannel, type BrandChannel } from "@opencode/util/brand"

// Derives every platform icon from the path-only mark checked into the UI package. Run from
// packages/desktop on macOS: `bun run script/generate-icons.ts`. The generated PNG, ICO, ICNS and web
// assets are committed, so builds never run this script or read the source oneagent directory.

type Channel = Exclude<BrandChannel, "local">

const packageDir = path.resolve(import.meta.dir, "..")

const markPath = path.join(packageDir, "../ui/src/assets/brand/rongda-ai-mark.png")

const logoPath = path.join(packageDir, "../ui/src/assets/brand/rongda-ai-logo.png")

const appPublic = path.join(packageDir, "../app/public")

const channels: readonly Channel[] = ["dev", "beta", "prod"]

const badges: Record<Channel, { readonly label: string; readonly fill: string } | undefined> = {
  dev: { label: "DEV", fill: "#0B6BCB" },
  beta: { label: "BETA", fill: "#C2410C" },
  prod: undefined,
}

const dataURI = (file: string, bytes: Buffer) =>
  `data:${file.endsWith(".svg") ? "image/svg+xml" : "image/png"};base64,${bytes.toString("base64")}`

function iconSVG(channel: Channel, mark: string) {
  const badge = badges[channel]

  const overlay = badge
    ? `  <rect x="312" y="790" width="400" height="90" rx="45" fill="${badge.fill}"/>
  <text x="512" y="855" text-anchor="middle" font-family="Helvetica, Arial, sans-serif" font-size="54" font-weight="700" fill="#ffffff">${badge.label}</text>
`
    : ""

  return `<svg xmlns="http://www.w3.org/2000/svg" width="1024" height="1024" viewBox="0 0 1024 1024">
  <rect x="100" y="100" width="824" height="824" rx="185" fill="#ffffff"/>
  <image href="${mark}" x="${badge ? 202 : 160}" y="${badge ? 130 : 160}" width="${badge ? 620 : 704}" height="${badge ? 620 : 704}"/>
${overlay}</svg>`
}

function foregroundSVG(mark: string) {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="1024" height="1024" viewBox="0 0 1024 1024">
  <image href="${mark}" x="230" y="230" width="564" height="564"/>
</svg>`
}

function shareSVG(logo: string) {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="630" viewBox="0 0 1200 630">
  <rect width="1200" height="630" fill="#F8F7F7"/>
  <image href="${logo}" x="150" y="235" width="900" height="376" preserveAspectRatio="xMidYMid meet"/>
</svg>`
}

function run(command: readonly string[]) {
  const result = Bun.spawnSync(command)

  if (result.exitCode !== 0) throw new Error(`${command.join(" ")} failed: ${result.stderr.toString()}`)
}

function render(svg: string, out: string, width = 1024, height = width) {
  const source = `${out}.source.svg`

  return writeFile(source, svg)
    .then(() => run(["rsvg-convert", "-w", String(width), "-h", String(height), source, "-o", out]))
    .then(() => rm(source, { force: true }))
    .then(() => out)
}

async function resize(source: string, size: number, out: string) {
  await mkdir(path.dirname(out), { recursive: true })
  run(["sips", "-z", String(size), String(size), source, "--out", out])
}

async function iconSet(source: string, out: string) {
  const root = await mkdtemp(path.join(tmpdir(), "rdai-iconset-"))

  const iconset = path.join(root, "icon.iconset")

  const entries = [
    [16, "icon_16x16.png"],
    [32, "icon_16x16@2x.png"],
    [32, "icon_32x32.png"],
    [64, "icon_32x32@2x.png"],
    [128, "icon_128x128.png"],
    [256, "icon_128x128@2x.png"],
    [256, "icon_256x256.png"],
    [512, "icon_256x256@2x.png"],
    [512, "icon_512x512.png"],
    [1024, "icon_512x512@2x.png"],
  ] as const

  try {
    await mkdir(iconset, { recursive: true })
    await Promise.all(entries.map(([size, name]) => resize(source, size, path.join(iconset, name))))
    run(["iconutil", "-c", "icns", iconset, "-o", out])
  } finally {
    await rm(root, { recursive: true, force: true })
  }
}

async function ico(source: string, out: string) {
  const sizes = [16, 24, 32, 48, 64, 128, 256]

  const images = await Promise.all(
    sizes.map(async (size) => {
      const file = path.join(await mkdtemp(path.join(tmpdir(), "rdai-ico-")), `${size}.png`)

      await resize(source, size, file)

      return { size, bytes: await readFile(file) }
    }),
  )

  const header = Buffer.alloc(6)
  header.writeUInt16LE(0, 0)
  header.writeUInt16LE(1, 2)
  header.writeUInt16LE(images.length, 4)

  const directory = Buffer.alloc(16 * images.length)
  let offset = header.length + directory.length

  images.forEach(({ size, bytes }, index) => {
    const entry = index * 16
    directory.writeUInt8(size >= 256 ? 0 : size, entry)
    directory.writeUInt8(size >= 256 ? 0 : size, entry + 1)
    directory.writeUInt8(0, entry + 2)
    directory.writeUInt8(0, entry + 3)
    directory.writeUInt16LE(1, entry + 4)
    directory.writeUInt16LE(32, entry + 6)
    directory.writeUInt32LE(bytes.length, entry + 8)
    directory.writeUInt32LE(offset, entry + 12)
    offset += bytes.length
  })

  await writeFile(out, Buffer.concat([header, directory, ...images.map((image) => image.bytes)]))
}

const androidDensities = [
  ["mdpi", 48, 108],
  ["hdpi", 72, 162],
  ["xhdpi", 96, 216],
  ["xxhdpi", 144, 324],
  ["xxxhdpi", 192, 432],
] as const

const iosIcons = [
  [20, "AppIcon-20x20@1x.png"],
  [40, "AppIcon-20x20@2x.png"],
  [40, "AppIcon-20x20@2x-1.png"],
  [60, "AppIcon-20x20@3x.png"],
  [29, "AppIcon-29x29@1x.png"],
  [58, "AppIcon-29x29@2x.png"],
  [58, "AppIcon-29x29@2x-1.png"],
  [87, "AppIcon-29x29@3x.png"],
  [40, "AppIcon-40x40@1x.png"],
  [80, "AppIcon-40x40@2x.png"],
  [80, "AppIcon-40x40@2x-1.png"],
  [120, "AppIcon-40x40@3x.png"],
  [120, "AppIcon-60x60@2x.png"],
  [180, "AppIcon-60x60@3x.png"],
  [76, "AppIcon-76x76@1x.png"],
  [152, "AppIcon-76x76@2x.png"],
  [167, "AppIcon-83.5x83.5@2x.png"],
  [1024, "AppIcon-512@2x.png"],
] as const

const mark = (await readFile(markPath)).toString("base64")

const markData = dataURI(markPath, Buffer.from(mark, "base64"))

const logoData = dataURI(logoPath, await readFile(logoPath))

for (const channel of channels) {
  const dir = path.join(packageDir, "icons", channel)
  const base = await render(iconSVG(channel, markData), path.join(dir, "icon-base.png"))
  const foreground = await render(foregroundSVG(markData), path.join(dir, "foreground-base.png"))
  const png = path.join(dir, "icon.png")

  await resize(base, 512, png)
  await resize(base, 256, path.join(dir, "dock.png"))
  await resize(base, 128, path.join(dir, "128x128.png"))
  await resize(base, 256, path.join(dir, "128x128@2x.png"))
  await resize(base, 32, path.join(dir, "32x32.png"))
  await resize(base, 64, path.join(dir, "64x64.png"))
  await resize(base, 50, path.join(dir, "StoreLogo.png"))
  await Promise.all(
    [30, 44, 71, 89, 107, 142, 150, 284, 310].map((size) =>
      resize(base, size, path.join(dir, `Square${size}x${size}Logo.png`)),
    ),
  )

  await ico(base, path.join(dir, "icon.ico"))
  await iconSet(base, path.join(dir, "icon.icns"))

  await Promise.all(
    androidDensities.flatMap(([density, launcher, foregroundSize]) => {
      const target = path.join(dir, "android", `mipmap-${density}`)

      return [
        resize(base, launcher, path.join(target, "ic_launcher.png")),
        resize(base, launcher, path.join(target, "ic_launcher_round.png")),
        resize(foreground, foregroundSize, path.join(target, "ic_launcher_foreground.png")),
      ]
    }),
  )

  await Promise.all(iosIcons.map(([size, name]) => resize(base, size, path.join(dir, "ios", name))))
  await rm(base, { force: true })
  await rm(foreground, { force: true })
}

const prod = path.join(packageDir, "icons", "prod")

for (const [name, size] of [
  ["web-app-manifest-192x192.png", 192],
  ["web-app-manifest-512x512.png", 512],
  ["favicon-96x96.png", 96],
  ["favicon-96x96-v3.png", 96],
  ["apple-touch-icon.png", 180],
  ["apple-touch-icon-v3.png", 180],
] as const)
  await resize(path.join(prod, "icon.png"), size, path.join(appPublic, name))

await writeFile(path.join(appPublic, "favicon.ico"), await readFile(path.join(prod, "icon.ico")))

await writeFile(path.join(appPublic, "favicon-v3.ico"), await readFile(path.join(prod, "icon.ico")))

await writeFile(path.join(appPublic, "favicon-v3.svg"), iconSVG("prod", markData))

await writeFile(path.join(appPublic, "favicon.svg"), iconSVG("prod", markData))

await render(shareSVG(logoData), path.join(appPublic, "social-share.png"), 1200, 630)

console.log(`Generated icons for ${channels.join(", ")} from ${markPath}`)
