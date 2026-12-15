---
id: USAGE
from: []
paths: [test/usage, test/types.test.ts, CLAUDE.md, CONTRIBUTING.md]
verify: NODE_ENV=lyn-test bun test test/usage test/types.test.ts
verified_sha: 47792adf8320bc1b9372d014e4b1201f44894834
---
# Usage scenarios and HTTP conformance

## Sub-features
- Usage scenarios: code written as a user would, through the public entries only (LYN-18)
- HTTP conformance table (RFC 9110) on a typical app (LYN-18)
- Positive type matrix of common zod schemas (LYN-18)
- Configuration errors as `LynConfigError`, one JSON Content-Type for every body (LYN-24)

## Access
Test suites only: `test/usage/` and `test/types.test.ts`. No public API.

## Criteria
- AC-1 `test/usage/` holds one file per profile (POC CRUD, SaaS with auth and organizations, public API with OpenAPI); they import only the public entries (`@rouret/lyn`, `@rouret/lyn/db`, `@rouret/lyn/auth`) and test helpers under `test/` and `testing/`, never `#lyn/*` or `src/`.
- AC-2 An HTTP conformance table runs on a typical app: GET, POST, PUT, DELETE statuses, 404, 405 with `Allow`, OPTIONS 204 with `Allow`, 204 without a body, `Content-Type` of success and error bodies, HEAD.
- AC-3 Every gap found by the 2026-12-15 audit is a `test.failing` case named after its fix ticket (LYN-21, LYN-25, LYN-26), so the fix ticket turns it into a plain test.
- AC-4 `test/types.test.ts` has a positive matrix: `z.enum`, `z.uuid()`, `.default()`, `z.array` and string formats, accepted in body, query and params.
- AC-5 Every `TODO(lyn)` in `examples/` names its fix ticket, and that ticket has a case in `test/usage/` (a `test.failing` or a `@ts-expect-error` naming it).
- AC-6 Every configuration error raised while building an app or a route (route path, duplicate route, reserved prefix, `server.*`, `cors`, `rateLimit`) is a `LynConfigError` exported from `@rouret/lyn`, with an unchanged message.
- AC-7 Error responses carry the same `Content-Type: application/json` as JSON successes.

## Steering
1. `NODE_ENV=lyn-test bun test test/usage` with Postgres for the SaaS profile (verified)
Proof: the suites pass, with the known gaps reported as failing tests that fail.

## Integration
Recipe: CLAUDE.md, section "Testing": every new or changed public API adds its usage scenario, and a `TODO(lyn)` in the example has its `test.failing` case. Test levels: CONTRIBUTING.md.

## Pitfalls
- A `test.failing` that starts passing fails the run: the fix ticket must turn it into `test`.
