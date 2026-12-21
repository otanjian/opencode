import { strict } from "node:assert"
import { mkdtemp, readFile, readdir, rm } from "node:fs/promises"
import { createServer, type AddressInfo } from "node:net"
import { tmpdir } from "node:os"
import path from "node:path"
import { createSapMcp } from "../src/main/rsm/sap"

async function freePort() {
  const server = createServer()
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve))
  // SAFETY: listen resolved on the TCP loopback socket, never a pipe.
  const address = server.address() as AddressInfo
  await new Promise<void>((resolve) => server.close(() => resolve()))

  return address.port
}

async function verify(folder: string) {
  const home = await mkdtemp(path.join(tmpdir(), "rdai sap "))
  const store = new Map<string, string>()
  let failure = ""

  const options = {
    home,
    components: path.join(home, "components"),
    get: (name: string, key: string) => store.get(name + key) ?? null,
    set: (name: string, key: string, value: string) => store.set(name + key, value),
    flush: () => failure !== "storage",
  }

  const profile = { origin: "http://localhost", tenantId: "acceptance", userId: "smoke" }
  const requests: string[] = []

  const source = async (relative: string) => {
    requests.push(relative)
    const query = new URL(relative, profile.origin).searchParams
    const file = relative === "manifest" ? "manifest.json" : query.get("version") + "/" + query.get("target") + ".zip"
    const data = await readFile(path.join(folder, file))

    if (failure === "signature" && relative === "manifest")
      return new Response(data.toString("utf8").replaceAll(/"signature"\s*:\s*"[^"]+"/g, '"signature":"bad"')).body!

    if (failure === "digest" && relative !== "manifest") data[0] ^= 1

    return new Response(data).body!
  }

  const client = createSapMcp(options)
  const next = createSapMcp(options)
  const ready = ["running", "running"]

  try {
    client.connect({ scope: profile, source })
    const scope = client.status().scope
    strict.equal(client.status().component, "none")
    const ports = { abapPort: await freePort(), pyrfcPort: await freePort() }
    await client.write(ports, scope)
    strict.equal(requests.length, 0)
    const installed = await client.control("install", scope)
    console.log("install", installed.component, installed.version, installed.issue, installed.servers)
    strict.ok(installed.settings.configured)
    strict.deepEqual(
      installed.servers.map((item) => item.status),
      ["stopped", "stopped"],
    )
    strict.equal(requests.length, 2)
    const original = await readdir(options.components)

    for (const scenario of ["signature", "digest", "storage"]) {
      failure = scenario
      const result = await client.control("update", scope)
      strict.equal(result.issue, scenario === "storage" ? "storage" : "integrity")
      strict.equal(result.settings.configured, true)
      strict.deepEqual(await readdir(options.components), original)
    }

    failure = ""
    strict.equal(requests.length, 7)
    requests.length = 0
    await Promise.all([client.installFor("sap-assistant-test15"), client.installFor("sap-workbench-test15")])
    console.log("start", client.status().servers)
    strict.deepEqual(
      client.status().servers.map((item) => item.status),
      ready,
    )
    await client.control("stop", scope, "abap")
    strict.deepEqual(
      client.status().servers.map((item) => item.status),
      ["stopped", "running"],
    )
    await client.installFor("sap-workbench")
    strict.deepEqual(
      client.status().servers.map((item) => item.status),
      ready,
    )
    await client.write({ enabled: true, language: "ZH" }, scope)
    strict.ok(client.status().restartRequired)
    await client.control("stop", scope)
    client.connect({ scope: profile, source })
    strict.deepEqual(
      client.status().servers.map((item) => item.status),
      ["stopped", "stopped"],
    )
    await client.dispose()
    next.connect({ scope: profile, source })
    strict.equal(next.status().operation, "start")
    await next.control("start", scope)
    strict.deepEqual(
      next.status().servers.map((item) => item.status),
      ready,
    )
    await next.control("uninstall", scope)
    strict.equal(next.status().component, "none")
    strict.equal(next.status().settings.enabled, false)
    strict.equal(next.status().servers[0].connection?.language, "ZH")
    strict.equal(requests.length, 0)
    await Promise.all([next.installFor("sap-assistant"), next.installFor("sap-workbench")])
    strict.deepEqual(
      next.status().servers.map((item) => item.status),
      ready,
    )
    strict.equal(requests.length, 2)
    console.log(process.platform, process.arch, "PASS", requests)
  } finally {
    await Promise.all([client.dispose(), next.dispose()])
    await rm(home, { recursive: true, force: true })
  }
}

void verify(process.argv[2])
