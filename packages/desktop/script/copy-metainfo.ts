import { brandChannel } from "@opencode/util/brand"
import { resolveChannel } from "./utils"

const arg = process.argv[2]

const channel = arg === "dev" || arg === "beta" || arg === "prod" ? arg : resolveChannel()

const identity = brandChannel(channel)

const summary = `AI-assisted coding desktop client${channel !== "prod" ? ` (${channel})` : ""}`

// No RDAI website, bug tracker or screenshot service is configured yet, so the metainfo only states what is true.
const xml = `<?xml version="1.0" encoding="UTF-8"?>
<component type="desktop-application">
  <id>${identity.appID}</id>

  <metadata_license>CC0-1.0</metadata_license>
  <project_license>MIT</project_license>

  <name>${identity.displayName}</name>
  <summary>${summary}</summary>

  <description>
    <p>
      ${identity.displayName} is a desktop client for AI-assisted coding.
    </p>
  </description>

  <launchable type="desktop-id">${identity.appID}.desktop</launchable>

  <content_rating type="oars-1.1" />
</component>
`

await Bun.write(`resources/${identity.appID}.metainfo.xml`, xml)

console.log(`Generated metainfo for ${channel} at resources/${identity.appID}.metainfo.xml`)
