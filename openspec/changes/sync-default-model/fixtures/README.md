# Desktop model-config contract

This repository consumes one endpoint and does not implement it. The companion rsmagent service owns
`GET /api/desktop/runtime/model-config`; its implementation and deployment are tracked in that repository.

## Basis

- Authentication reuses the verified native Bearer and `X-Tenant-ID`, the same authorization and tenant
  boundary as the other `/api/desktop/runtime/*` calls.
- The response is `{ status: "success", data: ... }` with `Cache-Control: no-store`. The payload is the
  default model resolution already used by the server, not a second model-selection path.
- The server enables desktop key distribution with its own configuration. When disabled it returns 403, and
  this client reports `model-forbidden` without reading a management endpoint or a masked key.
- `protocol_version` is `1`. The client accepts only the packaged protocols in
  `packages/schema/src/rsm-model.ts`; an unknown protocol is `model-protocol-unsupported`.
- `api_key` is a real credential. A masked value (containing `*`, `•` or `…`) or a value shorter than 8
  characters fails the consumer schema as `model-invalid`.

## Sample

`model-config.success.json` is synthetic: the instance, user, tenant, host and key are placeholders and must
never be used for a real deployment. Tests exercise the consumer contract with this shape; deployment
verification replaces it with a real server answer and records the protocol actually exercised.
