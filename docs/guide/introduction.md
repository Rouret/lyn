---
description: "What Lyn is, who it is for, what it includes and what it doesn't do yet."
---

# What is Lyn?

Lyn is an all-in-one backend framework for [Bun](https://bun.sh): typed
routes, validation, Postgres, migrations and auth, already wired
together. One `bun add`, no stack to assemble. You chain routes, describe
their inputs with [Zod](https://zod.dev), and Lyn gives you typed
handlers, request validation and consistent JSON errors.

```ts
import { Lyn, z } from "@rouret/lyn";

await new Lyn()
  .get("/", () => "Hello World")
  .post(
    "/users",
    ({ body }) => ({ message: `Hello ${body.name}` }),
    { body: z.object({ name: z.string() }) }
  )
  .listen(3000);
```

## Who it is for

Lyn is made for **proofs of concept, solo developers and agencies**: people
who want a working, safe API quickly, without having to assemble a stack first.

It doesn't try to replace general-purpose frameworks. It makes a few choices
for you so you can start writing routes right away.

## What you get

| | |
| --- | --- |
| **Typed handlers** | `body`, `params` and `query` are typed from your Zod schemas. Without a schema, they don't exist on the context. |
| **Validation** | Invalid requests are rejected with a `400` before your handler runs. |
| **One error format** | Every error, from `404` to a crash in your code, is the same JSON shape. Internal details never leak. |
| **Checked configuration** | Environment variables are validated and typed when the app starts, not when they are first used. |
| **Postgres built in** | Pass a Drizzle schema, get a typed `db` in every handler. |
| **Auth built in** | Sign-up, sign-in and sessions, with `{ auth: true }` on the routes that need a user. |
| **Typed responses** | A `response` schema types what a handler returns and strips the fields it doesn't list. |
| **OpenAPI** | A document of your routes, and an interactive page to try them. |
| **Safe defaults** | Security headers, `Host` check, body size limit, timeouts, CORS and rate limiting. |
| **Logs** | One log line per request, with a request id, ready for production. |
| **Tests without a server** | `app.handle(request)` runs a request through the app in memory. |

## Batteries included

`bun add @rouret/lyn` installs everything Lyn uses: Drizzle and its
migration tool, better-auth, Zod, pino. You never add a package, pick a
version or read an "X is not installed" error, and the versions you get
are the ones Lyn is tested with.

The cost is disk, not speed: an app without a database or auth still
downloads them, but loads only what it uses. Auth, for example, is only
loaded by `@rouret/lyn/auth`.

Import these libraries through Lyn's entries (`@rouret/lyn/db`,
`@rouret/lyn/auth`), not on their own: a second copy at another version
would break their types silently.

## What it doesn't do (yet)

- **Bun only.** Lyn does not run on Node.js or Deno.
- **No middlewares, route groups or plugins** for now.

Each page ends with what is not supported yet on its topic.

## With an AI assistant

The documentation is published for language models too, following the
[llms.txt](https://llmstxt.org) convention:

- [`llms.txt`](https://rouret.github.io/lyn/llms.txt): an index of every
  page, with a link to its Markdown source.
- [`llms-full.txt`](https://rouret.github.io/lyn/llms-full.txt): every
  page in one file.

Give one of these URLs to your assistant, or add it to your editor's
documentation sources, before asking it to write a Lyn app.

## Next steps

- [Getting started](getting-started.md): your first server in five minutes.
- [Routing](../essentials/routing.md): how routes and paths work.
