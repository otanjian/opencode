import { expect, test } from "bun:test"
import { RsmChildMessage, type RsmToolCall } from "@opencode/schema/rsm-runtime"
import { Option, Schema } from "effect"
import path from "node:path"

test("private IPC correlates concurrent tools, waits beyond 15 seconds, times out once and exits on disconnect", async () => {
  const calls: RsmToolCall[] = []
  const child = Bun.spawn([process.execPath, path.join(import.meta.dir, "fixture/rsm-ipc.ts")], {
    stdout: "pipe",
    stderr: "pipe",
    ipc(input: unknown, child) {
      if (input === "respond") {
        for (const call of calls.toReversed())
          child.send({
            type: "tool-result",
            id: call.call_id,
            reply: { ok: true, result: { content: [{ type: "text", text: call.call_id }], isError: false } },
          })
        return
      }
      if (input === "disconnect") return child.disconnect()
      const decoded = Schema.decodeUnknownOption(RsmChildMessage)(input)
      if (Option.isNone(decoded)) return
      const message = decoded.value
      if (message.type === "channel-ready")
        child.send({
          type: "bind",
          binding: {
            id: "sap",
            name: "SAP",
            description: "",
            instructions: "",
            model: null,
            tools: {},
            skills: [],
          },
        })
      if (message.type === "tool-call") calls.push(message.call)
    },
  })
  try {
    const [stdout, stderr, code] = await Promise.all([
      new Response(child.stdout).text(),
      new Response(child.stderr).text(),
      child.exited,
    ])
    expect({ stderr, code }).toEqual({ stderr: "", code: 0 })
    const result = JSON.parse(stdout)
    expect(result.permission).toBe("Desktop permission check timed out")
    expect(result.beforeReply).toEqual([])
    expect(
      result.replies.map((reply: { result: { content: { text: string }[] } }) => reply.result.content[0].text),
    ).toEqual(["first", "second"])
    expect(result.timeout).toEqual({
      ok: false,
      message: "Server tool timed out; result unknown. Do not replay automatically.",
    })
    expect(calls.map((call) => call.call_id)).toEqual(["first", "second", "timeout", "disconnect"])
  } finally {
    child.kill()
    await child.exited
  }
})
