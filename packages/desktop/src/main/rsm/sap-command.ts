import path from "node:path"

/** Native command used to install the local SAP gateway dependencies. */
export function sapDependencyCommand(runtime: { platform: NodeJS.Platform; systemRoot?: string }) {
  if (runtime.platform === "win32")
    return {
      file: path.win32.join(runtime.systemRoot || "C:\\Windows", "System32", "cmd.exe"),
      // cmd scripts require an interpreter. The command is fixed: checkout paths remain in cwd, never shell text.
      args: ["/d", "/s", "/c", "npm.cmd install --no-audit --no-fund"],
    }

  return { file: "npm", args: ["install", "--no-audit", "--no-fund"] }
}
