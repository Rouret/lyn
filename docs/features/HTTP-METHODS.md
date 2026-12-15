---
id: HTTP-METHODS
from: []
paths: [src/index.ts, src/types.ts, src/utils.ts, src/request.ts, src/router.ts, src/http-method.ts, src/error.ts, src/features/auth.ts, src/features/cors.ts]
verify: NODE_ENV=lyn-test bun test test/http-methods.test.ts test/auth.test.ts test/types.test.ts test/usage (with TEST_DATABASE_URL for the auth cases)
verified_sha: pending
---
# HTTP methods: HEAD and PATCH

## Sub-features
- HEAD answered on every GET route (LYN-22)
- `app.patch` route builder (LYN-22)

## Access
`app.patch(path, handler, validation?)`; HEAD needs nothing: every GET route answers it.

## Criteria
- AC-1 `HEAD` on a GET route answers the GET status and headers (`Content-Type` included) with an empty body; the handler runs with the same validation.
- AC-2 `Allow` (405 and OPTIONS) lists `HEAD` right after `GET`, and always ends with `OPTIONS`: a path with GET and POST gives `GET, HEAD, POST, OPTIONS`.
- AC-3 `app.patch(path, handler, validation?)` registers a PATCH route, typed like `put` (body, params, query, auth guards), default status 200.
- AC-4 The OpenAPI document lists PATCH operations, and no HEAD operation.
- AC-5 `HEAD` on a path without a GET route answers 405 like any other method.
- AC-6 A cookie-authenticated PATCH from an untrusted origin answers 403 `CSRF`, like POST, PUT and DELETE.
- AC-7 `HEAD` on the auth routes (`basePath/*`) answers 405 and never reaches better-auth; their `Allow` lists no HEAD.
- AC-8 `HEAD` goes through the same pipeline as GET: a guarded route answers 401 without a session, CORS headers are kept, the rate limit counts it, and an error answer has no body either.
- AC-9 A 204 answer has no body and no `Content-Type` through `handle()` too, even when a DELETE handler returns a value.

## Steering
1. `createTestClient(app).send(method, path)` on an app built with `TEST_LYN_CONFIG` (verified)
Proof: status, headers and body of the response.

## Integration
Recipe: CLAUDE.md, section "Conventions" (new HTTP method).

## Pitfalls
- `Bun.serve` drops a HEAD body itself, `handle()` does not: Lyn must empty it.
