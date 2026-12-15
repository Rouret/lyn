---
id: ROUTE-PARAMS
from: []
paths: [src/types.ts, src/index.ts, src/request.ts]
verify: NODE_ENV=lyn-test bun test test/route-params.test.ts test/usage test/types.test.ts
verified_sha: pending
---
# Path params typed from the route path

## Sub-features
- `ctx.params` inferred from the path literal, without a params schema (LYN-20)

## Access
Any route whose path has `:name` segments: `app.get("/users/:id", ({ params }) => params.id)`.

## Criteria
- AC-1 On `/users/:id` without a params schema, `ctx.params.id` is a `string` holding the raw (decoded) segment: `GET /users/42` gives `"42"`.
- AC-2 Every `:name` of the path is a key of `ctx.params` (`/orgs/:org/users/:id` gives `org` and `id`); reading a key that is not in the path is a type error.
- AC-3 With a params schema, `ctx.params` keeps the schema's types and coercion (`z.number()` gives a number).
- AC-4 A params schema key that is not a `:name` of the path is a type error (it already throws at registration).
- AC-5 A route without `:name` segments exposes no `ctx.params` key to read: reading `params.id` there is a type error.

## Steering
1. `createTestClient(app).get(...)` on an app built with `TEST_LYN_CONFIG` (unverified: to prove)
Proof: JSON body of the response, and `tsc --noEmit` on the type cases.

## Integration
Recipe: CLAUDE.md, section "Typing".

## Pitfalls
- The wildcard `*` is not a param: it is not in `ctx.params`.
