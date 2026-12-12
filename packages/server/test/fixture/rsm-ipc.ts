import { jest } from "bun:test"
import { RsmRuntime } from "@opencode/core/rsm-runtime"
import { bindDesktopRuntime } from "../../src/rsm-runtime"

await bindDesktopRuntime()
const call = RsmRuntime.current()!.call!
jest.useFakeTimers()
const settled: string[] = []
const pending = ["first", "second"].map((id) =>
  call({
    call_id: id,
    tool_id: "sap_query",
    arguments: { id },
  }).then((reply) => {
    settled.push(id)
    return reply
  }),
)
jest.advanceTimersByTime(16_000)
await Promise.resolve()
const beforeReply = [...settled]
process.send!("respond")
const replies = await Promise.all(pending)
const timed = call({ call_id: "timeout", tool_id: "sap_query", arguments: {} })
jest.advanceTimersByTime(60_000)
const timeout = await timed
jest.useRealTimers()
console.log(JSON.stringify({ beforeReply, replies, timeout }))
void call({ call_id: "disconnect", tool_id: "sap_query", arguments: {} })
process.send!("disconnect")
