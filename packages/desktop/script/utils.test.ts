import { afterEach, expect, test } from "bun:test"
import { chmod, copyFile, mkdir, mkdtemp, rm, stat } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"
import { copyBuiltCliToResources, versionFile, windowsify } from "./utils"

const target = process.env.OPENCODE_TARGET

afterEach(() => {
  if (target === undefined) delete process.env.OPENCODE_TARGET
  else process.env.OPENCODE_TARGET = target
})

test.each([
  { target: "windows-x64", expected: "opencode-cli.exe" },
  { target: "windows-arm64", expected: "opencode-cli.exe" },
  { target: "darwin-x64", expected: "opencode-cli" },
  { target: "darwin-arm64", expected: "opencode-cli" },
  { target: "linux-x64", expected: "opencode-cli" },
])("names the CLI resource for $target", ({ target, expected }) => {
  process.env.OPENCODE_TARGET = target
  expect(windowsify("opencode-cli")).toBe(expected)
  expect(windowsify("opencode-cli.exe")).toBe("opencode-cli.exe")
})

test.each([
  { target: "windows-x64", package: "cli-windows-x64-baseline", machine: 0x8664 },
  { target: "windows-arm64", package: "cli-windows-arm64", machine: 0xaa64 },
])("copies $target PE bytes and version without macOS signing", async (item) => {
  process.env.OPENCODE_TARGET = item.target
  const root = await mkdtemp(path.join(tmpdir(), "desktop-cli-copy-"))

  try {
    const pkg = path.join(root, item.package)
    await mkdir(path.join(pkg, "bin"), { recursive: true })
    // Minimal PE-header fixture: copying must preserve it without asking macOS to sign it.
    const bytes = Buffer.alloc(512)
    bytes.write("MZ")
    bytes.writeUInt32LE(0x80, 0x3c)
    bytes.write("PE\0\0", 0x80)
    bytes.writeUInt16LE(item.machine, 0x84)
    await Bun.write(path.join(pkg, "bin/opencode.exe"), bytes)
    await chmod(path.join(pkg, "bin/opencode.exe"), 0o644)
    await Bun.write(path.join(pkg, "package.json"), JSON.stringify({ version: "2.4.5-test" }))
    const dest = path.join(root, "opencode-cli.exe")

    await copyBuiltCliToResources(root, dest)

    expect(await Bun.file(dest).bytes()).toEqual(new Uint8Array(bytes))
    expect(await Bun.file(versionFile(dest)).text()).toBe("2.4.5-test")

    if (process.platform === "darwin") {
      const signature = Bun.spawn(["codesign", "--display", dest], { stderr: "pipe" })
      expect(await new Response(signature.stderr).text()).toContain("code object is not signed at all")
      expect(await signature.exited).toBe(1)
    }

    if (process.platform !== "win32") expect((await stat(dest)).mode & 0o777).toBe(0o644)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

// Apple signing tools and a real system Mach-O are only available on a macOS host.
test.skipIf(process.platform !== "darwin")("keeps native macOS CLI permissions and ad hoc signing", async () => {
  process.env.OPENCODE_TARGET = process.arch === "arm64" ? "darwin-arm64" : "darwin-x64"
  const root = await mkdtemp(path.join(tmpdir(), "desktop-cli-copy-"))

  try {
    const pkg = path.join(root, process.arch === "arm64" ? "cli-darwin-arm64" : "cli-darwin-x64-baseline")
    await mkdir(path.join(pkg, "bin"), { recursive: true })
    await copyFile("/usr/bin/true", path.join(pkg, "bin/opencode"))
    await chmod(path.join(pkg, "bin/opencode"), 0o644)
    await Bun.write(path.join(pkg, "package.json"), JSON.stringify({ version: "2.4.5-test" }))
    const dest = path.join(root, "opencode-cli")

    await copyBuiltCliToResources(root, dest)

    expect((await stat(dest)).mode & 0o777).toBe(0o755)
    expect(await Bun.file(versionFile(dest)).text()).toBe("2.4.5-test")
    const signature = Bun.spawn(["codesign", "--verify", "--strict", dest], { stderr: "pipe" })
    expect(await new Response(signature.stderr).text()).toBe("")
    expect(await signature.exited).toBe(0)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})
