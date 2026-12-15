import { execFile } from "node:child_process"
import path from "node:path"
import { promisify } from "node:util"

// Require an explicit success response. The default updater verifier can skip validation
// when Windows PowerShell is unavailable or cannot serialize the signature.
export async function verifyWindowsSignature(file: string, publisher: string, thumbprint?: string) {
  if (!publisher.trim()) throw new Error("Missing Windows publisher")

  const shell = path.win32.join(
    process.env.SystemRoot || "C:\\Windows",
    "System32/WindowsPowerShell/v1.0/powershell.exe",
  )
  const command = `
    $ErrorActionPreference = "Stop"
    $signature = Get-AuthenticodeSignature -LiteralPath $env:RDAI_VERIFY_FILE
    if ($signature.Status -ne "Valid" -or
        $signature.SignerCertificate.GetNameInfo("SimpleName", $false) -cne $env:RDAI_VERIFY_NAME -or
        ($env:RDAI_VERIFY_SHA1 -and $signature.SignerCertificate.Thumbprint -ne $env:RDAI_VERIFY_SHA1)) { exit 1 }
    Write-Output "Valid"
  `
  const result = await promisify(execFile)(shell, ["-NoProfile", "-NonInteractive", "-Command", command], {
    windowsHide: true,
    timeout: 60_000,
    env: {
      ...process.env,
      RDAI_VERIFY_FILE: file,
      RDAI_VERIFY_NAME: publisher,
      RDAI_VERIFY_SHA1: thumbprint ?? "",
    },
  })

  if (result.stdout.trim() !== "Valid") throw new Error("Windows signature verification failed")
}
