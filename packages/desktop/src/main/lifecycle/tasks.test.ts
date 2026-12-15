import { expect, test } from "bun:test"
import { tasksIdle } from "./tasks"
import { acknowledgeFlush, requestFlush } from "../storage/flush"

test("defers updates during a running task and refuses an unreachable or malformed status", async () => {
  let result = '{"data":{"session":{"busy":true}}}'

  using server = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    fetch(request) {
      if (new URL(request.url).pathname !== "/api/session/active") return new Response(null, { status: 404 })

      if (request.headers.get("authorization") !== "Basic " + btoa("opencode:fixture"))
        return new Response(null, { status: 401 })

      return new Response(result)
    },
  })

  const endpoint = { url: server.url.origin, password: "fixture" }
  expect(await tasksIdle([endpoint])).toBe(false)
  result = '{"data":{}}'
  expect(await tasksIdle([endpoint])).toBe(true)
  await expect(tasksIdle([endpoint, { ...endpoint, password: null }])).rejects.toThrow("401")
  result = "{}"
  await expect(tasksIdle([endpoint])).rejects.toThrow()
  server.stop(true)
  await expect(tasksIdle([endpoint])).rejects.toThrow()
})

test("requires a successful acknowledgement from the exact window, with timeout and retry", async () => {
  await expect(requestFlush(1, () => false)).rejects.toThrow()
  await expect(
    requestFlush(
      1,
      (id) => {
        acknowledgeFlush(2, id, true)

        return true
      },
      10,
    ),
  ).rejects.toThrow()
  await expect(
    requestFlush(1, (id) => {
      acknowledgeFlush(1, id, false)

      return true
    }),
  ).rejects.toThrow()
  await requestFlush(1, (id) => {
    acknowledgeFlush(1, id, true)

    return true
  })
})
