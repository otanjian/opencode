import { expect, test } from "bun:test"
import { verifyWindowsSignature } from "./windows-signature.js"

test("rejects an unsigned file even when Windows PowerShell is unavailable", async () => {
  await expect(verifyWindowsSignature(import.meta.filename, "RDAI")).rejects.toThrow()
})

test("requires an explicit Windows publisher", async () => {
  await expect(verifyWindowsSignature(import.meta.filename, "  ")).rejects.toThrow("Missing Windows publisher")
})
