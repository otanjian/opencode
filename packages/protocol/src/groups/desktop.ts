import { Tool } from "@opencode/schema/tool"
import { Location } from "@opencode/schema/location"
import { HttpApiEndpoint, HttpApiGroup, OpenApi } from "effect/http-api"
import { LocationQuery, locationQueryOpenApi } from "./location.js"

export const DesktopGroup = HttpApiGroup.make("server.desktop")
  .add(
    HttpApiEndpoint.get("desktop.extensions", "/api/experimental/desktop/extensions", {
      query: LocationQuery,
      success: Location.response(Tool.Extensions),
    })
      .annotateMerge(locationQueryOpenApi)
      .annotateMerge(
        OpenApi.annotations({
          identifier: "experimental.desktop.extensions",
          summary: "List desktop extensions",
          description:
            "List registered tools and the active enterprise agent's extension bindings. Experimental: may change without compatibility guarantees.",
          transform: (operation) => ({ ...operation, tags: ["experimental"] }),
        }),
      ),
  )
  .annotateMerge(
    OpenApi.annotations({
      title: "desktop",
      description: "Desktop extension routes.",
    }),
  )
