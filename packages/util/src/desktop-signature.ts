import { verify } from "node:crypto"

const key = Buffer.from("MCowBQYDK2VwAyEAMdzu5urmBn5WeEbAshicoBveJa3/Xt/RQ1145i8XF/g=", "base64")

type Manifest = {
  version: string
  files: readonly { url: string; size: number; sha512: string }[]
  releaseNotes?: string
  signature?: string
}

// Use a fixed field order independent of YAML parsing and electron-updater's extra fields.
export function releasePayload(manifest: Manifest) {
  const files = manifest.files.map((file) => [file.url, file.size, file.sha512])
  return Buffer.from(JSON.stringify(["RDAI desktop update v1", manifest.version, files, manifest.releaseNotes]))
}

export function verifyRelease(manifest: Manifest) {
  if (
    !manifest.signature ||
    !verify(
      null,
      releasePayload(manifest),
      { key, type: "spki", format: "der" },
      Buffer.from(manifest.signature, "base64"),
    )
  )
    throw new Error("Invalid RDAI update signature")
}

type SapBuild = { version: string; target: string; size: number; sha512: string }

// Keep the signing domain separate from the desktop application feed.
export function sapPayload(build: SapBuild) {
  return Buffer.from(JSON.stringify(["RDAI sap-mcp v1", build.version, build.target, build.size, build.sha512]))
}

export function verifySapBuild(build: SapBuild & { signature: string }) {
  return verify(null, sapPayload(build), { key, type: "spki", format: "der" }, Buffer.from(build.signature, "base64"))
}
