import type { CallToolResult } from "@modelcontextprotocol/client"
import type { McpClient } from "./client.js"

// A server-backed tool returns the same wire shape without opening a local MCP connection.
export function toCallToolResult(result: {
  content: ReadonlyArray<CallToolResult["content"][number]>
  isError?: boolean
  structuredContent?: unknown
}): McpClient.CallToolResult {
  return {
    isError: result.isError === true,
    structured: result.structuredContent,
    content: result.content.flatMap((part): McpClient.CallToolContent[] => {
      if (part.type === "text") return [{ type: "text", text: part.text }]
      if (part.type === "image" || part.type === "audio")
        return [{ type: "media", data: part.data, mimeType: part.mimeType }]
      if (part.type === "resource_link") return [{ type: "text", text: part.uri }]
      if (part.type === "resource") {
        const resource = part.resource
        if ("text" in resource) return [{ type: "text", text: resource.text }]
        if ("blob" in resource && resource.mimeType !== undefined)
          return [{ type: "media", data: resource.blob, mimeType: resource.mimeType, uri: resource.uri }]
        return [{ type: "text", text: resource.uri }]
      }
      return []
    }),
  }
}
