---
id: AUTH-APIKEY
from: []
paths: [src/auth.ts, src/features/openapi.ts]
verify: NODE_ENV=lyn-test TEST_DATABASE_URL=postgres://lyn:lyn@localhost:54329/lyn_test bun test test/auth-api-key.test.ts
verified_sha:
---
# API keys

## Sub-features
- API keys accepted on guarded routes (`apiKey: true`)
- Configurable header (LYN-27)

## Access
`defineAuth({ apiKey: true | { apiKeyHeaders?, schema? } })`.

## Criteria
- AC-1 With `apiKey: { apiKeyHeaders: "x-acme-key" }`, a valid key in `x-acme-key` answers 200 as its owner on an `{ auth: true }` route; in `x-api-key` it gets 401.
- AC-2 With `apiKeyHeaders: ["x-a", "x-b"]`, a valid key is accepted in either header.
- AC-3 With `openapi`, the API key security scheme is `{ type: "apiKey", in: "header", name: "x-acme-key" }`.
- AC-4 `apiKey: { apiKeyHeaders }` typechecks without a cast; `disableKeyHashing`, `enableSessionForAPIKeys`, `customAPIKeyGetter` are type errors; `apiKey: true` and `{ schema }` keep working.

## Driving
1. `test/auth-api-key.test.ts` on the test Postgres (unverified: to prove)
Evidence: a request with the key in the custom header acts as its owner, the default header is refused.

## Integration
Recipe: CLAUDE.md, section "Auth".

## Pitfalls
- The pins hold at run time, not only in the types: an object passed through a variable with `disableKeyHashing` or `enableSessionForAPIKeys: false` still stores hashed keys and opens a session (test "keeps keys hashed and sessions on when unsafe options get past the types").
- `apiKeyHeaders` must be a non-empty string or a non-empty list of non-empty strings, else `LynAuthError` (test "refuses apiKeyHeaders").
- Browsers must be allowed to send the custom header: add it to `cors.allowedHeaders` (not automatic).
