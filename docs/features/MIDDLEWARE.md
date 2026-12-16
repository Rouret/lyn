---
id: MIDDLEWARE
from: [LYN-12]
paths: [src/index.ts, src/request.ts, src/types.ts, docs/**/*middleware*]
verify: NODE_ENV=lyn-test bun test test/middleware.test.ts test/usage/middleware.test.ts
verified_sha:
---
# Custom middleware

## Sub-features
- `app.use(fn)`: chainable middleware that can add typed fields to the handler context or answer early (LYN-12)

## Access
`app.use(async (ctx) => ({ ... }))` on a `Lyn` instance, before the routes it applies to.

## Criteria
- AC-1 `app.use(fn)` returns the app. The object `fn` returns is merged into the context of every route declared after the call, and is typed there; a route declared before the call neither runs `fn` nor sees the fields in its types. Returning `undefined` adds nothing.
- AC-2 Middlewares run in `use()` order, each one awaited, and each sees, typed, the fields added by the earlier ones.
- AC-3 A middleware receives `request`, `set`, `ip`, `signal` and the app context (`db`, `auth`). With auth configured it also receives `user` and `session`: the signed-in user on a route declaring `auth`, `null` otherwise (typed `| null`).
- AC-4 A middleware returning a `Response` answers with it: later middlewares, validation and the handler do not run; the response still carries `X-Request-Id`, the security headers and CORS.
- AC-5 A middleware throwing a LynError answers with the usual JSON error and its status; any other throw goes through the features' `mapError`, else answers the generic 500.
- AC-6 Order: rate limit, routing, authentication, middlewares, validation, handler. A middleware does not run on a 404, a 405, an OPTIONS answer, a 429, or a 401 from the route's `auth` guard; it runs before body, params and query validation.
- AC-7 `set.status` and `set.headers` written by a middleware apply to the handler's response.

## Driving
1. `app.handle(new Request(...))` on an app built with `TEST_LYN_CONFIG` (verified)
2. A signed-in user and a row read from the test Postgres database inside a middleware (verified)
Evidence: status, headers and JSON body of the responses, handler and middleware call counts, `tsc --noEmit` on the type cases.

## Integration
Recipe: CLAUDE.md, sections "Route registration" and "Request lifecycle".

## Pitfalls
- Scope follows declaration order: `use()` after a route does not apply to it.
- `use()` changes the app's type through its return value: chain it, or keep the returned app, or a route runs the middleware without its fields in the types.
- A middleware must not read the request body: validation reads it afterwards.
- Handlers may return numbers and booleans (already sent as JSON at run time); the frozen AC-1 test relies on it.
