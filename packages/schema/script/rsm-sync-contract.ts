import { Schema } from "effect"
import { RsmSync } from "../src/rsm-sync.js"

const target = process.argv[2]
if (!target) throw new Error("A contract output path is required")

const document = (schema: Schema.Top) => {
  const value = Schema.toJsonSchemaDocument(schema, { onExcessProperty: "error" })
  return { $schema: "https://json-schema.org/draft/2020-12/schema", ...value.schema, $defs: value.definitions }
}
const snapshot: RsmSync.Snapshot = {
  session_id: "ses_example",
  revision: 1,
  deleted: false,
  info: { title: "Synthetic chat", created_at: 1000, updated_at: 2000 },
  messages: [{ id: "msg_example", role: "user", parts: [{ type: "text", text: "合成示例 / synthetic example" }] }],
  tokens: { input: 10.5, output: 3, reasoning: 2, cache: { read: 7, write: 4 } },
  cost: 0.0000000123,
}
const request: RsmSync.Batch = {
  protocol_version: 1,
  instance_id: "inst_example",
  source_id: "src_example",
  sessions: [snapshot],
}
const content =
  JSON.stringify(
    {
      protocol_version: 1,
      endpoint: RsmSync.endpoint,
      identifier: "experimental.desktop-sync.batch",
      description: "Experimental: may change without compatibility guarantees.",
      max_bytes: RsmSync.maxBytes,
      max_sessions: RsmSync.maxSessions,
      request: document(RsmSync.Batch),
      response: document(RsmSync.Receipt),
      rules: [
        "UTF-8 JSON request bytes include the entire envelope",
        "Unique session_id within each batch",
        "Deleted snapshots have an empty messages array",
        "Owner comes only from verified native Bearer and tenant context",
        "Greater revisions replace; repeated/older revisions are acknowledged without mutation",
        "Acknowledgements echo the submitted revision, not the stored newer revision",
        "All writes commit together before acknowledgement",
      ],
      errors: {
        "400": ["invalid_request"],
        "401": ["authentication_required", "session_expired"],
        "403": ["native_client_required", "tenant_forbidden", "csrf_failed"],
        "409": ["instance_mismatch"],
        "413": ["payload_too_large"],
        "429": ["Retry-After header"],
        "500": ["internal"],
        "503": ["feature_unavailable", "dependency_unavailable"],
      },
      examples: {
        request,
        deleted: { ...request, sessions: [{ ...snapshot, revision: 2, deleted: true, messages: [] }] },
        response: {
          status: "success",
          data: { source_id: request.source_id, accepted: [{ session_id: snapshot.session_id, revision: 1 }] },
        },
        disabled: { status: "error", code: "feature_unavailable", message: "desktop sync is not enabled" },
      },
    },
    null,
    2,
  ) + "\n"
if (process.argv.includes("--check")) {
  if ((await Bun.file(target).text()) !== content) throw new Error("Chat sync contract is stale")
} else await Bun.write(target, content)
