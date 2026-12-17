---
id: RESPONSE-SCHEMA
from: [LYN-10]
paths: [src/types.ts, src/index.ts, src/request.ts, src/features/openapi.ts]
verify: NODE_ENV=lyn-test bun test test/response-schema.test.ts test/usage/typed-response.test.ts test/types.test.ts
verified_sha: 6c8d38b9a4e164d3dc6a1e7effcaf121b0b4a81e
---
# Typed response schema per route

## Sub-features
- `validation.response` types, parses and documents a route's success body (LYN-10)

## Access
`validation.response` of a route: any zod schema.

## Criteria
- AC-1 With `response`, a handler (sync or async) whose return value is not assignable to the schema's input type is a type error; a `Response` is still allowed. Without `response`, nothing changes.
- AC-2 The returned value (awaited when async) is parsed with the schema and the client receives the parsed output: keys an object schema does not declare are stripped.
- AC-3 A value the schema rejects answers `500 INTERNAL_SERVER_ERROR` with the generic body, and is logged at error with the failing paths, never the values.
- AC-4 A returned `Response` bypasses the schema (status, headers, body unchanged).
- AC-5 `set.status` and `set.headers` still apply to a validated response.
- AC-6 The OpenAPI success response of a route with `response` carries `content["application/json"].schema`, the schema's JSON Schema (output side); routes without `response` are unchanged.

## Driving
1. `app.handle(new Request(...))` on an app built with `TEST_LYN_CONFIG` (verified)
2. A row read from the test Postgres database, returned through a `response` schema (verified)
Evidence: status and JSON body of the response, captured log lines, `tsc --noEmit` on the type cases.

## Integration
Recipe: CLAUDE.md, sections "Request lifecycle" and "OpenAPI".

## Pitfalls
- The schema is parsed synchronously: an async refinement or transform throws and ends in the generic 500.
- A `DELETE` route keeps its default `204`, so the documented response content is never sent unless the handler sets another status.
