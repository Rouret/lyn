---
id: OPENAPI
from: []
paths: [src/features/openapi.ts, src/features/feature.ts, src/index.ts, src/types.ts]
verify: NODE_ENV=lyn-test bun test test/openapi.test.ts test/openapi-errors.test.ts test/types.test.ts
verified_sha: 44e4966
---
# OpenAPI document from zod schemas

## Sub-features
- Route inputs (path, params, query, body) and success status (LYN-8)
- Errors and security (LYN-9)

## Access
Constructor option `openapi: { path?, info: { title, version } }`; the document is served with `GET` on `path` (default `/openapi.json`).

## Criteria
- AC-1 `GET /openapi.json` returns an `openapi: "3.1.0"` document with the configured `info`; `GET /products/:id` (params `id: z.number()`) gives the path `/products/{id}`, operation `get`, parameter `id` `in: path`, required, of type `number`.
- AC-2 A query `page: z.number().optional()`, `q: z.string()` gives `page` (`in: query`, not required) and `q` (`in: query`, required).
- AC-3 A zod `body` gives a required `application/json` `requestBody` whose schema is the body's JSON Schema; the documented response is the method's default status (`201` for POST).
- AC-4 `openapi.path` serves the document elsewhere, and a user route on that path is refused at registration.
- AC-5 Without the `openapi` option, `GET /openapi.json` answers 404 NOT_FOUND.
- AC-6 The document's own route and the auth routes are not in the document.
- AC-7 `openapi.info` without `version` is a type error.
- AC-8 `components.schemas.LynError` exists: `code` (string, required), `message` (string, required), `cause` (optional).
- AC-9 A route with a `body`, `params` or `query` schema documents a `400` response referencing `LynError`; a route without a schema has none.
- AC-10 A `{ auth: true }` route (or a `role` / `permission` guard) documents `401` and `403` (`LynError`) and requires a cookie security scheme (`in: cookie`, session cookie name); a route without `auth` has neither `security` nor `401`.
- AC-11 With the bearer or API key plugins, their security schemes exist too and an `auth` route accepts any of the schemes.
- AC-12 A route with an organization guard also documents `404`.

## Steering
1. `createTestClient(app).get("/openapi.json")` on an app built with `TEST_LYN_CONFIG` (verified)
2. Same request on an app with `auth` (unreachable database: the document must not touch it) (verified)
Proof: JSON document read from the response.

## Integration
Recipe: CLAUDE.md, section "Features" (one file + one entry in `BUILT_IN_FEATURES`).

## Pitfalls
- `auth: "optional"` documents neither 401 nor 403 (Lyn never sends them) and adds `{}` to `security` (anonymous access).
- Security schemes are read from the resolved better-auth config (`$context`), once, without any SQL query: the cookie name is `lyn.session_token` (Lyn prefix).
- Schemas are generated on the input side (`io: "input"`): a field with `.default()` is not required. Test "documents a body field with a default as optional".
- A wildcard route becomes `{wildcard}`, a `string` path parameter. Test "turns a wildcard route into a path template with a string parameter".
- User routes are added after the constructor: the document is computed per request, not when the feature is created.
