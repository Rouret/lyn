---
description: "Add sign-up, sign-in and a protected route to a new app in about five minutes, from a browser, a script or an AI agent."
---

# User accounts in five minutes

This guide starts from an empty folder and ends with users who sign up,
confirm their email, sign in and call a protected route. It needs Bun and
a Postgres database. Every step is a file or a command: an AI agent can
follow it as written.

The [Authentication](../integrations/auth.md) page explains each option
in detail.

## 1. Install

```bash
mkdir my-api && cd my-api
bun init -y
bun add @rouret/lyn
```

## 2. Set the environment

```bash
# .env
DATABASE_URL=postgres://postgres:changeme@localhost:5432/app
BETTER_AUTH_SECRET=…                  # openssl rand -base64 32
BETTER_AUTH_URL=http://localhost:3000
```

Lyn refuses a secret shorter than 32 characters or a known placeholder.

## 3. Declare the auth

```ts
// src/auth.ts
import { defineAuth } from "@rouret/lyn/auth";

export const authConfig = defineAuth({
  appName: "My API",
  emailAndPassword: true,
  bearer: true, // lets scripts and agents send a token instead of a cookie
});
```

Keep this file free of other imports: the `lyn` commands load it.

## 4. Create the tables

```bash
bunx lyn auth generate   # writes src/db/auth-schema.ts
echo 'export * from "./auth-schema";' > src/db/schema.ts
bunx lyn db generate     # writes the SQL migration
bunx lyn db migrate      # applies it
```

## 5. Write the app

```ts
// src/index.ts
import { Lyn } from "@rouret/lyn";
import * as schema from "./db/schema";
import { authConfig } from "./auth";

await new Lyn({ database: { schema }, auth: authConfig })
  .get("/me", ({ user }) => ({ id: user.id, email: user.email }), { auth: true })
  .listen(3000);
```

```bash
NODE_ENV=development bun --hot run src/index.ts
```

`user` is typed, and only exists on routes with `auth`.

## 6. Try it

**Sign up.** The account is created, but can't sign in before the email
is confirmed:

```bash
curl -X POST localhost:3000/api/auth/sign-up/email \
  -H "Content-Type: application/json" \
  -d '{"email":"ada@example.com","password":"correct-horse-battery","name":"Ada"}'
```

**Confirm the email.** In development, without an email sender, Lyn logs
the email instead of sending it. Open the `url` printed in the log:

```txt
INFO: [Lyn] Auth email (no email.send configured, logged instead)
    kind: "verify-email"
    to: "ada@example.com"
    url: "http://localhost:3000/api/auth/verify-email?token=…"
```

**Sign in, then call the protected route.** A browser keeps the session
cookie. A script or an agent reads the token from the `set-auth-token`
header and sends it as a bearer token:

```bash
TOKEN=$(curl -s -D - -o /dev/null -X POST localhost:3000/api/auth/sign-in/email \
  -H "Content-Type: application/json" \
  -d '{"email":"ada@example.com","password":"correct-horse-battery"}' \
  | grep -i '^set-auth-token:' | cut -d' ' -f2 | tr -d '\r')

curl localhost:3000/me -H "Authorization: Bearer $TOKEN"
# {"id":"…","email":"ada@example.com"}

curl localhost:3000/me
# 401 {"code":"UNAUTHORIZED","message":"Authentication required"}
```

## What you got for free

- Passwords hashed with argon2id, 12 characters minimum.
- Sign-up limited to 3 requests per minute per client IP, sign-in to 5.
  A script that creates many accounts gets `429`: in tests, go through
  [`app.handle()`](testing.md) with a different `ip` per client.
- Cookie-authenticated writes from an untrusted origin are refused.
- Sign-up, sign-in and sign-out are logged with ids only.

The full list is in [What Lyn sets for you](../integrations/auth.md#what-lyn-sets-for-you).

## Before production

- Pass `email: { send }` to `defineAuth()`: outside development, Lyn
  refuses to start without it. See [Emails](../integrations/auth.md#emails).
- Use an `https` `BETTER_AUTH_URL` and set `server.clientIp`. See the
  [production checklist](../integrations/auth.md#production).

## Next steps

- [Roles and organizations](../integrations/auth.md#roles) to restrict routes.
- [API keys](../integrations/auth.md#api-keys) for long-lived machine access.
- [Social sign-in, magic links and passkeys](../integrations/auth.md#sign-in-methods).
