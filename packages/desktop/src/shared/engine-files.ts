import { Brand } from "@opencode/util/brand"

// The source CLI package, its commands and its version stay unchanged. Only desktop resources use these names.
export function engineFiles(platform: string) {
  const ext = platform === "win32" ? ".exe" : ""

  return {
    engine: `${Brand.name}-Engine${ext}`,
    development: `${Brand.name}-Engine-dev${ext}`,
    version: `${Brand.name}-Engine.version`,
    pty: `${Brand.name}-PTY${ext}`,
    identity: `${Brand.name}-identity.md`,
  }
}
