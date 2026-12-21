import { expect, test } from "bun:test"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"
import { Uint8ArrayReader, Uint8ArrayWriter, ZipWriter } from "@zip.js/zip.js"
import { rsmDefaultOrigin } from "../../shared/ipc-rpc/rsm"
import { extractSap, installSap, sapEndpoint, sapSource } from "./sap-package"

const signal = new AbortController().signal

test.each([
  ["https://example.org", "manifest"],
  [rsmDefaultOrigin, "https://example.org/manifest"],
  [rsmDefaultOrigin, "//example.org/download"],
  [rsmDefaultOrigin, "../manifest"],
])("never forwards desktop credentials from %s to %s", async (origin, relative) => {
  let calls = 0

  const source = sapSource(origin, "private", async () => {
    calls++

    return new Response("bad")
  })

  await expect(source(relative, signal)).rejects.toMatchObject({ issue: "source" })
  expect(calls).toBe(0)
})

test.each([
  [401, "expired"],
  [403, "denied"],
  [302, "network"],
  [206, "network"],
  [500, "network"],
] as const)("private native request rejects HTTP %s", async (status, issue) => {
  const source = sapSource(rsmDefaultOrigin, "private", async (url, options) => {
    expect(url).toBe("https://183.251.94.94:2223/api/desktop/components/sap-mcp/manifest")
    expect(options).toMatchObject({
      signal,
      redirect: "error",
      credentials: "omit",
      cache: "no-store",
      headers: { Authorization: "Bearer private" },
    })

    return new Response("unavailable", { status })
  })

  await expect(source("manifest", signal)).rejects.toMatchObject({ issue })
})

test.each([
  ["bad", "integrity"],
  ["x".repeat(65537), "integrity"],
  ['{"builds":[]}', "platform"],
  [
    JSON.stringify({
      builds: ["darwin-arm64", "darwin-x64", "win-x64"].map((target) => ({
        target,
        version: "1.0.0",
        size: 32,
        sha512: "0".repeat(128),
        signature: "invalid",
      })),
    }),
    ["darwin", "win32"].includes(process.platform) &&
    (process.arch === "x64" || (process.platform === "darwin" && process.arch === "arm64"))
      ? "integrity"
      : "platform",
  ],
])("a malformed, unsupported or unsigned manifest never triggers a download", async (raw, issue) => {
  const requests: string[] = []

  const source = sapSource(rsmDefaultOrigin, "private", async (url) => {
    requests.push(url)

    return new Response(raw)
  })

  await expect(installSap(tmpdir(), source, signal)).rejects.toMatchObject({ issue })
  expect(requests).toEqual([sapEndpoint.href + "manifest"])
})

test("a broken HTTP stream is retryable as a network failure", async () => {
  const stream = new ReadableStream<Uint8Array>({
    pull(controller) {
      controller.error(new Error("connection lost"))
    },
  })

  await expect(installSap(tmpdir(), async () => stream, signal)).rejects.toMatchObject({ issue: "network" })
})

test.each(["../outside", "a/../../escape", "/absolute", "C:/app.exe", "a\\escape", "a/file:stream", "bin/test."])(
  "refuses an unsafe archive path %s",
  async (name) => {
    const directory = await mkdtemp(path.join(tmpdir(), "sap-archive-"))
    const writer = new ZipWriter(new Uint8ArrayWriter(), { useWebWorkers: false })

    try {
      await writer.add(name, new Uint8ArrayReader(new Uint8Array([1])))
      const data = await writer.close()
      await expect(extractSap(data, directory, signal)).rejects.toMatchObject({ issue: "integrity" })
    } finally {
      await rm(directory, { recursive: true, force: true })
    }
  },
)
