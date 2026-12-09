import { describe, expect, test } from "bun:test"
import { consoleReturnWindow } from "./deep-links"

const scheme = "rongdaai"

describe("Console return deep links", () => {
  test("reads the originating Desktop window", () => {
    expect(consoleReturnWindow("rongdaai://console/authorized?window=window-a", scheme)).toBe("window-a")
    expect(consoleReturnWindow("rongdaai://console/authorized?window=window%20b", scheme)).toBe("window b")
  })

  test("rejects unrelated and malformed links", () => {
    expect(consoleReturnWindow("rongdaai://console/other?window=window-a", scheme)).toBeUndefined()
    expect(consoleReturnWindow("rongdaai://other/authorized?window=window-a", scheme)).toBeUndefined()
    expect(consoleReturnWindow("https://console/authorized?window=window-a", scheme)).toBeUndefined()
    expect(consoleReturnWindow("not a url", scheme)).toBeUndefined()
    expect(consoleReturnWindow("rongdaai://console/authorized", scheme)).toBeUndefined()
    expect(consoleReturnWindow("opencode://console/authorized?window=window-a", scheme)).toBeUndefined()
    expect(consoleReturnWindow("rongdaai-beta://console/authorized?window=window-a", scheme)).toBeUndefined()
  })
})
