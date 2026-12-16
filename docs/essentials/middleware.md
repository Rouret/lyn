---
description: "app.use(): run code before the handlers, add typed fields to their context, or answer the request early."
---

# Middleware

A middleware runs before the handlers of the routes declared after it. It
can add typed fields to their context, or answer the request itself.

```ts
import { Lyn } from "@rouret/lyn";

const app = new Lyn()
  .use(({ request }) => ({
    tenant: request.headers.get("x-tenant") ?? "public",
  }))
  .get("/whoami", ({ tenant }) => ({ tenant })); // tenant: string
```

## Adding to the context

`app.use(fn)` returns the app, so it chains with the routes. The object
`fn` returns is merged into the context of every route declared **after**
the call, and TypeScript knows its fields there. Return nothing to add
nothing.

```ts
new Lyn()
  .get("/health", () => "ok")          // no middleware runs here
  .use(() => ({ startedAt: Date.now() }))
  .get("/time", ({ startedAt }) => ({ startedAt }));
```

Scope follows declaration order: a `use()` placed after a route does not
apply to it.

Chain `use()` with the routes, or keep the app it returns: its fields are
only typed there. A route declared on the original variable still runs the
middleware, but its handler doesn't see the fields:

```ts
const app = new Lyn();
const withTenant = app.use(() => ({ tenant: "public" }));

withTenant.get("/a", ({ tenant }) => tenant); // typed
app.get("/b", ({ tenant }) => tenant); // runs the middleware, but a type error
```

## Several middlewares

Middlewares run in `use()` order, one after the other. Each one may be
`async`, and sees the fields added by the earlier ones:

```ts
new Lyn({ database: { schema } })
  .use(async ({ request, db }) => {
    const [tenant] = await db
      .select()
      .from(tenants)
      .where(eq(tenants.slug, request.headers.get("x-tenant") ?? ""));
    return { tenant };
  })
  .use(({ tenant }) => ({ plan: tenant?.plan ?? "free" }))
  .get("/plan", ({ plan }) => ({ plan }));
```

## What a middleware receives

| Field | Available |
| --- | --- |
| `request`, `set`, `signal`, `ip` | always, as in [handlers](handlers.md#the-context) |
| `db` | when a [database](../integrations/database.md) is configured |
| `auth` | when [auth](../integrations/auth.md) is configured |
| `user`, `session` | when auth is configured: the signed-in user on a route declaring `auth`, `null` otherwise |
| fields of earlier middlewares | always |

`body`, `params` and `query` are not there yet: a middleware runs before
validation. Don't read the request body in a middleware
(`request.json()`, `request.text()`): validation reads it afterwards and
would find it consumed. Read headers, the URL or cookies instead.

`set` is the handler's own: a status or header written by a middleware
applies to the response.

```ts
.use(({ set }) => {
  set.headers.set("Cache-Control", "no-store");
})
```

## Answering early

A middleware that returns a `Response` answers the request with it: later
middlewares, validation and the handler don't run. Lyn still adds
`X-Request-Id`, the [security headers](server.md#security-headers) and
CORS.

```ts
.use(({ request }) =>
  request.headers.get("x-tenant")
    ? undefined
    : Response.json({ code: "TENANT_REQUIRED" }, { status: 400 })
)
```

A thrown error is handled like one thrown by a handler: see
[Errors](errors.md).

## Order of a request

1. Rate limit.
2. Routing: a 404, a 405 or an `OPTIONS` answer runs no middleware.
3. The route's `auth` guard: a 401 runs no middleware.
4. Middlewares.
5. Body, params and query validation.
6. The handler.

The [request timeout](server.md#limits) covers middlewares and the
handler together.

::: info Not supported yet
- Middlewares on the authentication or OpenAPI routes: they never run there.
- Code that runs after the handler, on its response.
:::
