#!/usr/bin/env bun
import { parseArgs } from "node:util"
import path from "node:path"
import { restoreUpgrade, serviceDatabase } from "../src/main/storage/upgrade"

const options = parseArgs({
  options: {
    profile: { type: "string" },
    snapshot: { type: "string" },
    file: { type: "string" },
    "confirm-offline": { type: "boolean" },
  },
}).values

if (!options.profile || !options.snapshot || !options.file || !options["confirm-offline"])
  throw new Error(
    "Stop the app and its services first. Pass --profile <userData> --snapshot <id> --file <manifest name> --confirm-offline",
  )

const saved = await restoreUpgrade(path.resolve(options.profile), options.snapshot, options.file, serviceDatabase())

console.log(`Restored ${options.file}. Any previous files were preserved at ${saved}`)
