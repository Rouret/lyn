<h1 align="center">Lyn</h1>

<p align="center">
  <b>The Bun backend that comes already wired.</b><br />
  Postgres, migrations, auth, validation and OpenAPI are built in and preconfigured.<br />
  Pass your schema, write your routes: there is no ORM, auth library or middleware to set up.
</p>

<p align="center">
  🐘 Postgres + Drizzle&nbsp;&nbsp; 🔐 Auth&nbsp;&nbsp; 🧩 Zod validation&nbsp;&nbsp; 📖 OpenAPI&nbsp;&nbsp; 🛡️ Security defaults&nbsp;&nbsp; 📝 Logs
</p>

<p align="center">
  <a href="https://www.npmjs.com/package/@rouret/lyn"><img src="https://img.shields.io/npm/v/@rouret/lyn?color=cb3837&logo=npm" alt="npm version" /></a>
  <a href="https://github.com/Rouret/lyn/actions/workflows/ci.yml"><img src="https://github.com/Rouret/lyn/actions/workflows/ci.yml/badge.svg" alt="CI" /></a>
  <a href="https://rouret.github.io/lyn/"><img src="https://img.shields.io/badge/docs-rouret.github.io%2Flyn-646cff?logo=vitepress&logoColor=white" alt="Documentation" /></a>
  <a href="https://bun.sh"><img src="https://img.shields.io/badge/bun-%3E%3D1.3.6-f9f1e1?logo=bun" alt="Bun >= 1.3.6" /></a>
  <img src="https://img.shields.io/badge/TypeScript-strict-3178c6?logo=typescript&logoColor=white" alt="TypeScript strict" />
  <a href="https://rouret.github.io/lyn/llms.txt"><img src="https://img.shields.io/badge/llms.txt-available-10a37f" alt="llms.txt" /></a>
  <a href="LICENSE"><img src="https://img.shields.io/npm/l/@rouret/lyn" alt="MIT license" /></a>
</p>

<p align="center">
  <a href="https://rouret.github.io/lyn/">Documentation</a> |
  <a href="https://rouret.github.io/lyn/guide/getting-started">Getting started</a> |
  <a href="https://rouret.github.io/lyn/guides/user-accounts">User accounts in 5 minutes</a> |
  <a href="examples/feedback-board">Example</a> |
  <a href="CONTRIBUTING.md">Contributing</a>
</p>

```ts
import { Lyn } from "@rouret/lyn";
import { defineAuth } from "@rouret/lyn/auth";
import * as schema from "./db/schema";

await new Lyn({ database: { schema }, auth: defineAuth({ emailAndPassword: true }) })
  .get("/me/posts", ({ db, user }) =>
    db.query.posts.findMany({ where: (post, { eq }) => eq(post.authorId, user.id) }),
    { auth: true })
  .listen(3000);
```

That is a running API with a connection pool, sign-up and sign-in
routes, sessions, a typed `db` and a typed `user`. Elsewhere, each of
those is a library to pick, install and wire.

| With most frameworks | With Lyn |
| --- | --- |
| Pick an ORM and a driver, create a pool, share it with handlers | `database: { schema }`, then `db` in every handler |
| Pick an auth library, create its tables, write a guard | `auth: defineAuth(…)`, `lyn auth generate`, `{ auth: true }` |
| Write validation middleware, type the request by hand | Zod schemas, types inferred |
| Write an error handler, CORS, rate limit, security headers | One option each, safe by default |

Made for proofs of concept, solo developers and agencies: a working,
safe API quickly, without assembling a stack first.

## Contents

- [Installation](#installation)
- [Quick start](#quick-start)
- [Features](#features)
- [With an AI assistant](#with-an-ai-assistant)
- [Documentation](#documentation)
- [Example](#example)
- [Roadmap](#roadmap)

## Installation

```sh
bun add @rouret/lyn
```

Lyn runs on Bun only (`>= 1.3.6`) and needs TypeScript `>= 5.9`. Drizzle,
better-auth, Zod and pino come with it: there is nothing else to install.

## Quick start

Describe your tables with the Drizzle helpers exported by `@rouret/lyn/db`:

```ts
// src/db/schema.ts
import { pgTable, text, timestamp, uuid } from "@rouret/lyn/db";

export const users = pgTable("users", {
  id: uuid().primaryKey().defaultRandom(),
  email: text().notNull().unique(),
  displayName: text(),
  createdAt: timestamp().notNull().defaultNow(),
});
```

Pass the schema to Lyn, and every handler gets a typed `db`:

```ts
// src/index.ts
import { Lyn, z } from "@rouret/lyn";
import * as schema from "./db/schema";

await new Lyn({ database: { schema } })
  .get("/users", ({ db }) => db.query.users.findMany())
  .post(
    "/users",
    async ({ db, body }) => {
      const [user] = await db.insert(schema.users).values(body).returning();
      return user;
    },
    { body: z.object({ email: z.email(), displayName: z.string().optional() }) }
  )
  .listen(3000);
```

Create the table, then start the server:

```sh
echo "DATABASE_URL=postgres://postgres:changeme@localhost:5432/app" > .env
bunx lyn db generate && bunx lyn db migrate
NODE_ENV=development bun run src/index.ts
```

```sh
curl -X POST localhost:3000/users \
  -H "Content-Type: application/json" \
  -d '{"email":"ada@example.com"}'
# 201 {"id":"…","email":"ada@example.com","displayName":null,"createdAt":"…"}
```

A missing `DATABASE_URL`, an unreachable database or an invalid body are
caught before any query runs.

<img src="terminal.png" alt="Lyn running in a terminal" />

Add accounts with one more file: [User accounts in five
minutes](https://rouret.github.io/lyn/guides/user-accounts) goes from an
empty folder to sign-up, sign-in and a protected route.

## Features

| | |
| --- | --- |
| 🐘 **Postgres built in** | Pass a Drizzle schema, get a typed `db` in every handler. Migrations with `lyn db generate` and `lyn db migrate`, or `migrateOnStart`. |
| 🔐 **Auth built in** | better-auth with safe defaults: email and password, social sign-in, magic links, codes, two-factor, passkeys, roles, organizations, API keys. `{ auth: true }` protects a route. |
| 🧩 **Typed from your schemas** | `body`, `params` and `query` are validated and typed from Zod schemas. A `response` schema types the result and strips the fields it doesn't list. |
| 🛡️ **Safe by default** | One JSON error format that never leaks internals, security headers, `Host` check, body size limit, timeouts. |
| 🌐 **CORS and rate limiting** | One option each, preflight included, configurable per environment. |
| 📖 **OpenAPI** | An OpenAPI 3.1 document of your routes, and an interactive page to try them with `openapi.ui`. |
| ⚙️ **Checked configuration** | Environment variables are validated and typed at startup, with defaults. |
| 🔗 **Middleware** | `app.use(ctx => ({ … }))` adds typed fields to the context of the routes after it, or answers early. |
| 🚨 **Business errors** | `throw ErrorBuilder.notFound("POST_NOT_FOUND", "Post not found").build()` answers in the same JSON format. |
| 📝 **Logs** | One line per request with a request id, JSON in production. |
| 🧪 **Tests without a server** | `app.handle(request)` runs a request in memory. |
| ⚡ **Fast** | Around a microsecond of framework work per request. See [Performance](https://rouret.github.io/lyn/guides/performance). |

## With an AI assistant

The documentation follows the [llms.txt](https://llmstxt.org) convention.
Give your assistant one of these URLs before asking it to write a Lyn app:

- [`llms.txt`](https://rouret.github.io/lyn/llms.txt): an index of every page, linked to its Markdown source.
- [`llms-full.txt`](https://rouret.github.io/lyn/llms-full.txt): the whole documentation in one file.

## Documentation

| Topic | Pages |
| --- | --- |
| Introduction | [What is Lyn?](https://rouret.github.io/lyn/guide/introduction), [Getting started](https://rouret.github.io/lyn/guide/getting-started), [Project structure](https://rouret.github.io/lyn/guide/project-structure) |
| Essentials | [Routing](https://rouret.github.io/lyn/essentials/routing), [Handlers](https://rouret.github.io/lyn/essentials/handlers), [Validation](https://rouret.github.io/lyn/essentials/validation), [Middleware](https://rouret.github.io/lyn/essentials/middleware), [Errors](https://rouret.github.io/lyn/essentials/errors), [Server](https://rouret.github.io/lyn/essentials/server) |
| Configuration | [Overview](https://rouret.github.io/lyn/configuration/overview), [Environment variables](https://rouret.github.io/lyn/configuration/environment-variables), [CORS](https://rouret.github.io/lyn/configuration/cors), [Rate limiting](https://rouret.github.io/lyn/configuration/rate-limiting), [Logging](https://rouret.github.io/lyn/configuration/logging) |
| Integrations | [Database](https://rouret.github.io/lyn/integrations/database), [Migrations](https://rouret.github.io/lyn/integrations/migrations), [Authentication](https://rouret.github.io/lyn/integrations/auth), [OpenAPI](https://rouret.github.io/lyn/integrations/openapi) |
| Guides | [User accounts in five minutes](https://rouret.github.io/lyn/guides/user-accounts), [Best practices](https://rouret.github.io/lyn/guides/best-practices), [Security checklist](https://rouret.github.io/lyn/guides/security-checklist), [Testing](https://rouret.github.io/lyn/guides/testing), [Performance](https://rouret.github.io/lyn/guides/performance), [Production](https://rouret.github.io/lyn/guides/production) |
| Reference | [API](https://rouret.github.io/lyn/reference/api) |

## Example

[`examples/feedback-board`](examples/feedback-board) is a complete
product-feedback API: Postgres, migrations, sign-in, votes tied to
users, validation, transactions, CORS and tests.

## Roadmap

**Done**

- [x] Routing, validation, errors
- [x] Environment variables
- [x] Logging
- [x] CORS
- [x] Rate limit
- [x] Postgres with Drizzle
- [x] CLI and migrations
- [x] Authentication: email and password, social, magic links, codes, two-factor, passkeys
- [x] Authorization: roles, organizations and permissions, API keys
- [x] OpenAPI and a documentation page
- [x] Typed responses
- [x] Middleware with a typed context
- [x] Business errors with `ErrorBuilder`
- [x] Documentation and llms.txt
- [x] Example project
- [x] Publish to npm
- [x] Performance and benchmarking
- [x] [Security checklist](https://rouret.github.io/lyn/guides/security-checklist)

**Next**

- [ ] Configuration
- [ ] Cloudflare Workers
- [ ] Testing
- [ ] Cron
- [ ] OpenTelemetry
- [ ] Cache

## Contributing

Issues and pull requests are welcome. Read [CONTRIBUTING.md](CONTRIBUTING.md)
for the workflow and the checks to run.

## Contact

[X @RouretLucas](https://x.com/RouretLucas)

## License

[MIT](LICENSE)
