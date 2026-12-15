---
id: SEC-HEADERS
from: []
paths: [src/request.ts, src/index.ts, src/node-env.ts, src/features/auth.ts]
verify: NODE_ENV=lyn-test bun test test/security-headers.test.ts
verified_sha: db5d3ff
---
# Default security headers

## Sub-features
- Browser headers on every response (success, errors, preflight)
- HSTS outside development

## Access
Automatic, no option: every response Lyn builds (`handleResponse`, `handleError`, OPTIONS preflight, `invalidHostResponse`).

## Criteria
- AC-1 A successful response carries `Referrer-Policy: no-referrer`, `X-Frame-Options: DENY`, `Content-Security-Policy: default-src 'none'; frame-ancestors 'none'`.
- AC-2 404, 405, 400 VALIDATION and 500 responses carry the same headers.
- AC-3 A `Content-Security-Policy` set by the handler (`set.headers` or a `Response`) is kept.
- AC-4 `Strict-Transport-Security: max-age=31536000; includeSubDomains` when `NODE_ENV` is not `development`, `test` or `lyn-test`; absent otherwise.
- AC-5 The preflight's CORS headers are unchanged.

## Steering
1. `app.handle(new Request(...))` on an app built with `TEST_LYN_CONFIG` (verified)
Proof: headers read from the `Response`.

## Integration
Recipe: CLAUDE.md, sections "Request lifecycle" and "Features".

## Pitfalls
- The CORS preflight (204 OPTIONS) carries the headers too: test "adds the security headers to the CORS preflight response".
- `invalidHostResponse` carries them too, but can only be tested behind `listen()` (`handle()` does not check the Host): covered by review, not by a test.
- The HSTS value depends on `NODE_ENV` read when the app is built, not on each request.
- Never create a `Headers` object when the handler did not touch them (commit `perf(request)`).
