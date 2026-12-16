---
layout: home

hero:
  name: Lyn
  text: The Bun backend that comes already wired.
  tagline: Postgres, migrations, auth, validation and OpenAPI are built in and preconfigured. Pass your schema, write your routes. No ORM, auth library or middleware to set up.
  actions:
    - theme: brand
      text: Get started
      link: /guide/getting-started
    - theme: alt
      text: What is Lyn?
      link: /guide/introduction
    - theme: alt
      text: GitHub
      link: https://github.com/Rouret/lyn

features:
  - icon: 🐘
    title: Postgres built in
    details: Pass a Drizzle schema, get a typed db in every handler. Migrations with lyn db generate and lyn db migrate.
    link: /integrations/database
  - icon: 🔐
    title: Auth built in
    details: Email and password, social sign-in, magic links, passkeys, roles, organizations and API keys, with safe defaults.
    link: /integrations/auth
  - icon: 🧩
    title: Typed from your schemas
    details: Zod schemas validate body, params, query and the response. The handler context and the client contract follow.
    link: /essentials/validation
  - icon: 🛡️
    title: Safe by default
    details: One JSON error format that never leaks, security headers, Host check, body limits, timeouts, CORS and rate limiting.
    link: /guides/security-checklist
  - icon: 📖
    title: OpenAPI and a docs page
    details: An OpenAPI 3.1 document of your routes, and an interactive page to try them, with one option.
    link: /integrations/openapi
  - icon: 🤖
    title: Ready for AI assistants
    details: llms.txt and llms-full.txt give your assistant the whole documentation in one URL.
    link: /guide/introduction#with-an-ai-assistant
---

<div class="home-sections">

## From zero to a database-backed API

**1. Install**

```bash
bun add @rouret/lyn
```

**2. Point it at Postgres**

```bash
# .env
DATABASE_URL=postgres://localhost:5432/app
```

**3. Write your routes**

```ts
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
    { body: z.object({ email: z.email(), name: z.string() }) }
  )
  .listen(3000);
```

That's the whole app. The connection is checked at startup, `db` is typed
from your tables, invalid bodies get a `400`.

## What you don't have to do

| Usually | With Lyn |
| --- | --- |
| Install an ORM, a driver, and create a connection pool | Pass your schema |
| Make `db` available in every handler | It's in the context |
| Check the database is reachable before serving | Done by `listen()` |
| Validate env variables, and find a missing one in production | Checked and typed at startup |
| Write a validation middleware and type the request by hand | Zod schemas, types inferred |
| Write an error handler, and avoid leaking stack traces | One JSON error format, nothing leaks |
| Set up request logging and request ids | One line per request, built in |
| Pick, install and wire an auth library | `auth: defineAuth({ emailAndPassword: true })` |
| Write an OpenAPI document by hand | `openapi: { info, ui: "/docs" }` |

## Users in five minutes

Sign-up, sign-in and sessions, stored in the same Postgres database, with
nothing else to install. Protect a route with `{ auth: true }` and
`user` is typed in the handler:

```ts
new Lyn({ database: { schema }, auth: defineAuth({ emailAndPassword: true }) })
  .get("/me", ({ user }) => ({ email: user.email }), { auth: true });
```

Follow [User accounts in five minutes](/guides/user-accounts) from an
empty folder.

## Ready when you are

- [Getting started](/guide/getting-started): your first server in five minutes.
- [User accounts](/guides/user-accounts): sign-up, sign-in and a protected route.
- [Database](/integrations/database): everything `db` can do.
- [Testing](/guides/testing): test your routes without a server.
- [Best practices](/guides/best-practices): ship fast, without shipping badly.
- [Production](/guides/production): Dockerfile, GitHub Actions and GitLab CI.

</div>

<style>
.home-sections {
  max-width: 760px;
  margin: 0 auto;
}
.home-sections h2 {
  border-top: none;
  margin-top: 64px;
}
</style>
