---
id: OPENAPI
from: []
paths: [src/features/openapi.ts, src/features/feature.ts, src/index.ts, src/types.ts]
verify: NODE_ENV=lyn-test bun test test/openapi.test.ts test/openapi-errors.test.ts test/openapi-ui.test.ts test/types.test.ts
verified_sha: 44e4966
---
# OpenAPI document from zod schemas

## Sub-features
- Route inputs (path, params, query, body) and success status (LYN-8)
- Errors and security (LYN-9)
- Documentation page (LYN-11)

## Access
Constructor option `openapi: { path?, info: { title, version } }`; the document is served with `GET` on `path` (default `/openapi.json`). `openapi.ui: "/docs"` serves a Scalar documentation page reading that document (off by default, also served in production).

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
- AC-13 With `openapi: { info, ui: "/docs" }`, `GET /docs` answers 200 `text/html; charset=utf-8`; the page loads Scalar from jsDelivr at a pinned version with `integrity="sha384-…"` and `crossorigin="anonymous"`, and points Scalar to the document path.
- AC-14 The page's CSP allows scripts only from the pinned CDN script and the page's inline script (by hash: no `'unsafe-inline'` for scripts, no `'unsafe-eval'`), `connect-src 'self'`, `default-src 'none'`, `frame-ancestors 'none'`; another route keeps `default-src 'none'; frame-ancestors 'none'`.
- AC-15 Without `ui`, `GET /docs` answers 404 NOT_FOUND.
- AC-16 A user route on the `ui` path is refused at registration; `ui` equal to the document path throws `LynConfigError`.
- AC-17 The page route is not in the document.
- AC-18 With a custom `openapi.path`, the page points to that path.
- AC-19 With a strict `NODE_ENV`, the page is served, with `Strict-Transport-Security` and its own CSP.
- AC-20 `ui` is a `string` inside `openapi`, nowhere else (type error otherwise).

## Steering
1. `createTestClient(app).get("/openapi.json")` on an app built with `TEST_LYN_CONFIG` (verified)
2. Same request on an app with `auth` (unreachable database: the document must not touch it) (verified)
3. `bun run dev` sandbox with `openapi.ui`, open the page in a browser: the reference renders, the console shows no CSP violation (unverified: to prove)
Proof: JSON document read from the response; HTML page and its CSP header.

## Integration
Recipe: CLAUDE.md, section "Features" (one file + one entry in `BUILT_IN_FEATURES`).

## Pitfalls
- `auth: "optional"` documents neither 401 nor 403 (Lyn never sends them) and adds `{}` to `security` (anonymous access).
- Security schemes are read from the resolved better-auth config (`$context`), once, without any SQL query: the cookie name is `lyn.session_token` (Lyn prefix).
- Schemas are generated on the input side (`io: "input"`): a field with `.default()` is not required. Test "documents a body field with a default as optional".
- A wildcard route becomes `{wildcard}`, a `string` path parameter. Test "turns a wildcard route into a path template with a string parameter".
- The page CSP must follow Scalar's needs: its bundle injects `<style>` elements and inline style attributes, so `style-src` needs `'unsafe-inline'`; scripts stay pinned by URL + SRI and hash. Upgrading Scalar = new version, new `integrity`, then the browser check of Steering 3.
- User routes are added after the constructor: the document is computed per request, not when the feature is created.
