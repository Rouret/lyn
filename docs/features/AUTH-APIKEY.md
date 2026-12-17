---
id: AUTH-APIKEY
from: []
paths: [src/auth.ts, src/features/auth.ts, src/features/openapi.ts]
verify: NODE_ENV=lyn-test TEST_DATABASE_URL=postgres://lyn:lyn@localhost:54329/lyn_test bun test test/auth-api-key.test.ts
verified_sha: c324ea7
---
# API keys

## Sub-features
- API keys accepted on guarded routes (`apiKey: true`)
- Configurable header (LYN-27)
- A key opens no session on the auth endpoints (LYN-28)

## Access
`defineAuth({ apiKey: true | { apiKeyHeaders?, schema? } })`.

## Criteria
- AC-1 With `apiKey: { apiKeyHeaders: "x-acme-key" }`, a valid key in `x-acme-key` answers 200 as its owner on an `{ auth: true }` route; in `x-api-key` it gets 401.
- AC-2 With `apiKeyHeaders: ["x-a", "x-b"]`, a valid key is accepted in either header.
- AC-3 With `openapi`, the API key security scheme is `{ type: "apiKey", in: "header", name: "x-acme-key" }`.
- AC-4 `apiKey: { apiKeyHeaders }` typechecks without a cast; `disableKeyHashing`, `enableSessionForAPIKeys`, `customAPIKeyGetter` are type errors; `apiKey: true` and `{ schema }` keep working.
- AC-5 A request carrying only a valid key (no cookie) on `POST <basePath>/api-key/create` answers 401 and no key is created.
- AC-6 An admin's key alone on `<basePath>/admin/set-role` answers 401 and the target's role is unchanged.
- AC-7 A request with a session cookie and another user's key header on `<basePath>/get-session` gets the cookie's session.
- AC-8 With `apiKeyHeaders: ["x-a", "x-b"]`, a key in either header on `<basePath>/api-key/create` answers 401.
- AC-9 The API keys docs and the security checklist say a key only works on the app's guarded routes, never on the auth endpoints.

## Driving
1. `test/auth-api-key.test.ts` on the test Postgres (verified), AC-5 to AC-8 included (verified)
Evidence: a request with the key in the custom header acts as its owner, the default header is refused; on `<basePath>/*` every key header is stripped before better-auth sees the request.

## Integration
Recipe: CLAUDE.md, section "Auth".

## Pitfalls
- better-auth's admin endpoints already refuse a key session (they read an authoritative session): AC-6 guards that on upgrades.
- better-auth's api-key hook turns a key into a session on every better-auth endpoint (`enableSessionForAPIKeys` is pinned on): the auth routes strip the configured key headers, like `x-lyn-client-ip`, before calling `auth.handler`.
- The pins hold at run time, not only in the types: an object passed through a variable with `disableKeyHashing` or `enableSessionForAPIKeys: false` still stores hashed keys and opens a session (test "keeps keys hashed and sessions on when unsafe options get past the types").
- `apiKeyHeaders` must be a non-empty string or a non-empty list of non-empty strings, else `LynAuthError` (test "refuses apiKeyHeaders").
- Browsers must be allowed to send the custom header: add it to `cors.allowedHeaders` (not automatic).
