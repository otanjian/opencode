import { createHash, createPrivateKey, sign } from "node:crypto"
import { createReadStream } from "node:fs"
import { homedir } from "node:os"
import path from "node:path"
import { sapPayload, verifySapBuild } from "@opencode/util/desktop-signature"

const directory = path.resolve(process.argv[2] ?? "")

const version = path.basename(directory)

if (!/^\d+\.\d+\.\d+$/.test(version)) throw new Error("Pass the versioned SAP package directory")

const key = createPrivateKey(
  await Bun.file(path.join(homedir(), ".config/rdai-desktop/keys/release-ed25519.pem")).text(),
)

const builds = []

for (const target of ["darwin-arm64", "darwin-x64", "win-x64"]) {
  const file = path.join(directory, target + ".zip")
  const hash = createHash("sha512")

  for await (const chunk of createReadStream(file)) hash.update(chunk)
  const build = { target, version, size: Bun.file(file).size, sha512: hash.digest("hex") }
  const signed = { ...build, signature: sign(null, sapPayload(build), key).toString("base64") }

  if (!verifySapBuild(signed)) throw new Error("Signing key does not match the desktop release public key")
  builds.push(signed)
}

await Bun.write(path.join(directory, "../manifest.json"), JSON.stringify({ builds }, null, 2) + "\n")
