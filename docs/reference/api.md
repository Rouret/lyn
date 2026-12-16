---
description: "Every export, option, handler context field, app member, error code and CLI command."
---

# API reference

A summary of everything Lyn exposes. Each entry links to the page that
explains it.

## Exports

```ts
import { Lyn, z, logger, ErrorBuilder, LynError, LynEnvError, LynConfigError, LynDatabaseError, LynAuthError } from "@rouret/lyn";
import { pgTable, text, eq, sql /* … */ } from "@rouret/lyn/db";
import { defineAuth, html, type AuthEmail /* better-auth plugins */ } from "@rouret/lyn/auth";
import { defineConfig } from "@rouret/lyn/config";
```

| Export | Description |
| --- | --- |
| `Lyn` | The application class |
| `z` | Zod 4, re-exported |
| `logger` | The pino logger used by Lyn · [Logging](../configuration/logging.md#your-own-logs) |
| `ErrorBuilder` | Declares your own errors, thrown with `.build()` · [Errors](../essentials/errors.md#sending-your-own-errors) |
| `LynError` | The class of Lyn's own errors and of the errors `ErrorBuilder` builds · [Errors](../essentials/errors.md#sending-your-own-errors) |
| `LynEnvError` | Thrown by `new Lyn()` on invalid environment variables · [Environment variables](../configuration/environment-variables.md#when-something-is-wrong) |
| `LynConfigError` | Thrown by `new Lyn()` or a route method on an invalid option or route · [Routing](../essentials/routing.md#mistakes-caught-at-startup) |
| `LynDatabaseError` | Thrown by `listen()` when the database is unreachable · [Database](../integrations/database.md#startup-and-shutdown) |
| `LynAuthError` | Thrown by `new Lyn()` or `listen()` on an invalid auth setup · [Authentication](../integrations/auth.md) |
| `@rouret/lyn/db` | Everything from `drizzle-orm` and `drizzle-orm/pg-core` · [Database](../integrations/database.md) |
| `@rouret/lyn/auth` | `defineAuth`, `html`, `renderAuthEmail`, the email types, `createAuthMiddleware`, `APIError`, `apiKey`, `passkey` and every `better-auth/plugins` export · [Authentication](../integrations/auth.md) |
| `@rouret/lyn/config` | `defineConfig` for an optional `lyn.config.ts` · [Migrations](../integrations/migrations.md#other-paths) |

## `new Lyn(config?)`

Creates an app. Reads and checks the environment variables right away.

| Option | Type | Page |
| --- | --- | --- |
| `env` | `Record<string, { name; type: "string" \| "number" \| "boolean" \| "url"; minLength?; optional?; default? }>` | [Environment variables](../configuration/environment-variables.md) |
| `cors` | `{ origin, credentials?, allowedHeaders?, exposedHeaders?, maxAge? }`, or a function of `app.env` returning it | [CORS](../configuration/cors.md) |
| `rateLimit` | `{ max, windowMs?, key?, skip? }` | [Rate limiting](../configuration/rate-limiting.md) |
| `database` | `{ schema, url?, pool?, logQueries?, migrateOnStart?, statementTimeoutMs? }` | [Database](../integrations/database.md) |
| `auth` | the result of `defineAuth()`, needs `database` | [Authentication](../integrations/auth.md) |
| `openapi` | `{ info: { title, version }, path?, ui? }` | [OpenAPI](../integrations/openapi.md) |
| `start.hideLynLogo` | `boolean` | [Server](../essentials/server.md#starting) |
| `server.hostname` | `string`, default `"127.0.0.1"` | [Server](../essentials/server.md#who-can-reach-it) |
| `server.allowedHosts` | `string[]`, default loopback names | [Server](../essentials/server.md#who-can-reach-it) |
| `server.maxBodyBytes` | `number`, default `1048576` | [Server](../essentials/server.md#limits) |
| `server.requestTimeoutMs` | `number`, default `30000` | [Server](../essentials/server.md#limits) |
| `server.clientIp` | `"socket"` \| `{ header, hops? }`, default `"socket"` | [Server](../essentials/server.md#client-ip) |

## Routes

```ts
app.get(path, handler, validation?)
app.post(path, handler, validation?)
app.put(path, handler, validation?)
app.patch(path, handler, validation?)
app.delete(path, handler, validation?)
app.use(middleware)
```

Each returns the app, for chaining. `validation` is
`{ body?, params?, query?, auth?, response? }`, with no `body` on `get`. `auth` is
`true`, `"optional"`, `{ role }` or `{ permission, organization }`, see [Protecting routes](../integrations/auth.md#protecting-routes).
See [Routing](../essentials/routing.md) and [Validation](../essentials/validation.md).

`use` adds a middleware to the routes declared after it: the object it
returns is merged into their context, a `Response` answers the request.
See [Middleware](../essentials/middleware.md).

## Handler context

| Field | Description |
| --- | --- |
| `request` | The standard `Request` |
| `set.status` | Response status, defaults to the method's |
| `set.headers` | Response `Headers` |
| `signal` | `AbortSignal` aborted on timeout or client disconnect |
| `ip` | Client IP, from `server.clientIp` |
| `body`, `query` | Validated inputs, when a schema is given |
| `params` | Path parameters: strings named after the path, or validated by the params schema |
| `db` | Typed Drizzle instance, when a database is configured |
| `auth` | better-auth instance, when auth is configured |
| `user`, `session` | Signed-in user and session, on routes with `auth` |
| `organizationId` | Checked organization id, on routes with a permission guard |
| Middleware fields | What the middlewares declared before the route return |

See [Handlers](../essentials/handlers.md).

## App members

| Member | Description |
| --- | --- |
| `listen(port?)` | Runs the startup checks, then serves on `127.0.0.1` (or `server.hostname`). Returns a promise of the app. · [Server](../essentials/server.md#starting) |
| `stop()` | Stops the server and closes the database connection. · [Server](../essentials/server.md#stopping) |
| `handle(request, { ip }?)` | Runs a `Request` through the app without a server. Returns a promise of the `Response`. · [Server](../essentials/server.md#without-a-server) |
| `url` | Base URL of the running server. Throws before `listen()`. |
| `env` | Parsed environment variables, typed from `config.env`. |
| `db` | The Drizzle instance. A type error without `config.database`. |
| `auth` | The better-auth instance. A type error without `config.auth`. |

## Error codes

`INVALID_HOST`, `UNAUTHORIZED`, `FORBIDDEN`, `CSRF`, `VALIDATION`, `NO_BODY`, `INVALID_JSON`, `PAYLOAD_TOO_LARGE`, `REQUEST_TIMEOUT`, `TOO_MANY_REQUESTS`, `UNSUPPORTED_MEDIA_TYPE`,
`NOT_FOUND`, `METHOD_NOT_ALLOWED`, `CONFLICT`, `INTERNAL_SERVER_ERROR`.
See [Errors](../essentials/errors.md#error-codes).

## CLI

| Command | Description |
| --- | --- |
| `lyn db generate` | Writes the SQL migrations for your schema changes. |
| `lyn db migrate` | Applies the pending migrations to `DATABASE_URL`. |
| `lyn db studio` | Opens Drizzle Studio on `DATABASE_URL`. |
| `lyn auth generate` | Writes the tables your auth config needs. · [Authentication](../integrations/auth.md#setup) |
| `lyn auth promote <email> [role]` | Gives a user a role, `admin` by default. · [Roles](../integrations/auth.md#roles) |

See [Migrations](../integrations/migrations.md).
