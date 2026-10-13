# Authentication

Lyn ships sign-up, sign-in and sessions, powered by
[better-auth](https://better-auth.com), on top of your
[database](database.md). You say which sign-in methods the app offers;
Lyn sets up the routes, the tables, the cookies and every security
default.

```ts
// src/auth.ts
import { defineAuth } from "@rouret/lyn/auth";
import { sendEmail } from "./email";

export const authConfig = defineAuth({
  appName: "Acme",
  emailAndPassword: true,
  trustedOrigins: ["https://app.acme.com"],
  email: { send: sendEmail },
});
```

```ts
// src/index.ts
import { Lyn } from "@rouret/lyn";
import * as schema from "./db/schema";
import { authConfig } from "./auth";

await new Lyn({
  database: { schema },
  auth: authConfig,
  server: { clientIp: "socket" },
})
  .get("/me", ({ user }) => ({ id: user.id, email: user.email }), { auth: true })
  .get("/feed", ({ user }) => listFeed(user?.id), { auth: "optional" })
  .listen(3000);
```

Everything better-auth needs is installed with Lyn: don't add
`better-auth` to your project, import it through `@rouret/lyn/auth`.

## Setup

**1. Set two environment variables**

```bash
# .env
BETTER_AUTH_SECRET=…                  # openssl rand -base64 32
BETTER_AUTH_URL=http://localhost:3000 # the public URL of this API
```

| Variable | Rule |
| --- | --- |
| `BETTER_AUTH_SECRET` | At least 32 characters. Signs cookies and tokens: never commit it. |
| `BETTER_AUTH_URL` | The URL clients reach the API on. `https` outside development. |
| `BETTER_AUTH_TRUSTED_ORIGINS` | Optional. Extra trusted origins, comma-separated. |

They are checked with your other
[environment variables](../configuration/environment-variables.md), in
the same error.

**2. Declare the auth in `src/auth.ts`**

Keep it in its own file, as above. `src/auth.ts` must only call
`defineAuth()`: the CLI imports it, so it must not import your app or
connect to anything when loaded.

**3. Generate the tables**

```bash
bunx lyn auth generate   # writes src/db/auth-schema.ts
```

Export them from your schema:

```ts
// src/db/schema.ts
export * from "./auth-schema";
```

Then create the [migration](migrations.md) and apply it:

```bash
bunx lyn db generate
bunx lyn db migrate
```

Run `lyn auth generate` again whenever you change `defineAuth()`. If the
schema is out of date, `new Lyn()` throws a `LynAuthError` naming what is
missing, for example `user.locale missing`.

The `user` table is your users table: add your own columns through
`user.additionalFields`, not in a second table.

## Endpoints

Every better-auth endpoint is served under `/api/auth`:

| Endpoint | Does |
| --- | --- |
| `POST /api/auth/sign-up/email` | Creates an account and sends the verification email |
| `POST /api/auth/sign-in/email` | Signs in and sets the session cookie |
| `POST /api/auth/sign-out` | Signs out |
| `GET /api/auth/get-session` | Returns the current user and session |
| `POST /api/auth/request-password-reset` | Sends the reset email |
| `POST /api/auth/reset-password` | Sets a new password and signs out every session |

The full list is in
[better-auth's API docs](https://www.better-auth.com/docs/concepts/api).
Your own routes can't use a path under `/api/auth` (`/api/authors` is
fine). Change the prefix with `basePath`.

CORS, the [rate limit](../configuration/rate-limiting.md), the `Host`
check and the request log apply to these endpoints like to any route.

## Protecting routes

Add `auth` to the validation object of a route:

| `auth` | `user` and `session` | Without a valid session |
| --- | --- | --- |
| omitted | not on the context | — |
| `"optional"` | the session, or `null` | `null` |
| `true` | the session | `401 UNAUTHORIZED` |

```ts
.post("/projects", ({ user, body, db }) => createProject(db, user.id, body), {
  auth: true,
  body: projectSchema,
})
```

`user` and `session` are typed from your config, `additionalFields`
included. The session is checked before the body: an anonymous caller
gets a `401` without learning anything about your schema.

Active sessions are extended as they are used: Lyn forwards
better-auth's refreshed cookie on every guarded route.

### Cross-site requests

A `POST`, `PUT` or `DELETE` on a guarded route, authenticated by the
session cookie, must come from a trusted origin: its `Origin` header must
be `BETTER_AUTH_URL` or one of `trustedOrigins`, or the browser must send
`Sec-Fetch-Site: same-origin`. Otherwise:

- `auth: true` answers `403` with code `CSRF`,
- `auth: "optional"` ignores the session (`user` is `null`).

Clients that are not browsers send neither header and are let through.

::: warning
Only routes with `auth` get this check. A route that reads the session
itself with `auth.api.getSession()` must protect its writes on its own.
:::

## Calling better-auth in handlers

`ctx.auth` and `app.auth` are the better-auth instance. Calling
`auth.api` from a handler **sets no cookie by itself**. Either return
better-auth's response:

```ts
.post("/signup-with-invite", ({ auth, body, request }) =>
  auth.api.signUpEmail({ body, headers: request.headers, asResponse: true }),
  { body: signupSchema })
```

or copy its cookies:

```ts
.post("/login", async ({ auth, body, request, set }) => {
  const { headers, response } = await auth.api.signInEmail({
    body,
    headers: request.headers,
    returnHeaders: true,
  });
  for (const cookie of headers.getSetCookie()) set.headers.append("set-cookie", cookie);
  return { userId: response.user.id };
}, { body: loginSchema })
```

An error thrown by `auth.api` becomes a Lyn error with the same status
and better-auth's code, for example `401 INVALID_EMAIL_OR_PASSWORD`.

## Errors

Guarded routes answer in [Lyn's format](../essentials/errors.md). The
`/api/auth` endpoints keep better-auth's body:

```json
{ "code": "INVALID_EMAIL_OR_PASSWORD", "message": "Invalid email or password" }
```

Both have `code` and `message`: read those two and your client works with
every route.

A `429` on `/api/auth` comes either from your global
[`rateLimit`](../configuration/rate-limiting.md) (Lyn's body) or from
better-auth's own limits below (better-auth's body).

## Emails

`email.send` receives every auth email, ready to send:

```ts
import type { AuthEmail } from "@rouret/lyn/auth";

export const sendEmail = async ({ to, subject, text, html }: AuthEmail) => {
  await mailer.send({ to, subject, text, html });
};
```

| Field | |
| --- | --- |
| `kind` | `"verify-email"`, `"reset-password"`, `"change-email"` or `"delete-account"` |
| `to`, `subject` | The subject has no line breaks |
| `text`, `html` | In English. Every value in `html` is escaped |
| `url` | The link to follow |

Emails are sent in the background: the response doesn't wait, and
`stop()` waits up to 10 seconds for the ones still pending. A failed
send is logged, without the link.

In development, without `email.send`, emails are logged instead, link
included, so you can click it. Elsewhere `email.send` is required.

## Options

```ts
defineAuth({
  appName: "Acme",                // in emails. Default "Lyn app"
  basePath: "/api/auth",          // default
  cookiePrefix: "acme",           // default "lyn"
  emailAndPassword: {
    requireEmailVerification: true, // default
    minPasswordLength: 12,          // default
    maxPasswordLength: 128,         // default
    autoSignIn: true,               // default, when verification isn't required
  },
  emailVerification: { autoSignInAfterVerification: true },
  trustedOrigins: ["https://app.acme.com", "myapp://"],
  errorURL: "https://app.acme.com/auth/error",
  session: {
    expiresIn: 7 * 24 * 3600,     // seconds, default 7 days
    updateAge: 24 * 3600,         // default 1 day
    freshAge: 3600,               // default 1 hour
    cacheSeconds: 0,              // default off
    additionalFields: {},
  },
  user: {
    additionalFields: { plan: { type: "string", defaultValue: "free", input: false } },
    allowEmailChange: false,      // default
    allowDeletion: false,         // default
  },
  email: { send: sendEmail },
  hooks: {},                      // better-auth hooks
  databaseHooks: {},              // better-auth database hooks
  plugins: [],                    // better-auth plugins, see below
  auditLog: true,                 // default
  cookieDomain: undefined,        // share cookies with subdomains
});
```

- **`cookiePrefix`**: give each app its own when several run on
  `localhost` (cookies ignore ports). Changing it signs everyone out.
- **`trustedOrigins`**: exact origins and app schemes. Wildcards such as
  `https://*.acme.com` only work in development, and `"*"` never does.
- **`session.cacheSeconds`**: caches the session in an encrypted cookie.
  While cached, a sign-out elsewhere or a password reset takes up to this
  long to apply.
- **`cookieDomain`**: with it, a guarded write without an `Origin` header
  is refused, since a sibling subdomain could send it.

### Plugins

`plugins` takes any [better-auth plugin](https://www.better-auth.com/docs/concepts/plugins),
imported from `@rouret/lyn/auth`. Their fields are typed on `user` and
`session`:

```ts
import { defineAuth, twoFactor } from "@rouret/lyn/auth";

export const authConfig = defineAuth({ emailAndPassword: true, plugins: [twoFactor()] });
```

Lyn sets no defaults for them. Run `lyn auth generate` after adding one.
If a plugin turns off a security setting Lyn relies on, `listen()`
refuses to start.

## What Lyn sets for you

| | |
| --- | --- |
| Passwords | argon2id (19 MiB, 2 iterations), 12 to 128 characters |
| Email verification | required before the first sign-in |
| Password reset | link valid 30 minutes, signs out every session |
| Sign-up | an existing email gets the same answer as a new one |
| Cookies | `HttpOnly`, `SameSite=Lax`, `Secure` outside development |
| Rate limits | sign-in 5 per minute, sign-up, password reset and verification emails 3 per minute, 100 per 10 seconds otherwise; per client IP |
| Ids | UUIDs |
| Logs | sign-up, sign-in, sign-out, reset and revocations, with ids only. Auth requests are logged as `/api/auth/*`: some paths hold a token |

better-auth's own environment detection is not used: its origin and
CSRF checks and its rate limits are always on, whatever `NODE_ENV` or
`TEST` say.

### Environments

`development`, `test` and `lyn-test` are development environments. Any
other `NODE_ENV` (`production`, `staging`, a typo) is strict:

| | development | strict |
| --- | --- | --- |
| `BETTER_AUTH_URL` | `http` allowed | `https` required, `localhost` excepted |
| `email.send` | optional, emails are logged | required |
| Secure cookies | when the URL is `https` | always |
| Wildcard `trustedOrigins` | allowed | refused |
| [`server.clientIp`](../essentials/server.md#client-ip) | optional | required |

### CORS

With auth, [`cors`](../configuration/cors.md) needs `credentials: true`
and a list of origins (`"*"` is refused). CORS is not trust: list your
front end in `trustedOrigins` too, or sign-in from it is refused.

## Front end

Use better-auth's client, typed from your app:

```ts
// server
export type AppAuth = typeof app.auth;

// web app
import { createAuthClient } from "better-auth/react";
import { inferAdditionalFields } from "better-auth/client/plugins";
import type { AppAuth } from "@acme/api";

export const authClient = createAuthClient({
  baseURL: "https://api.acme.com",
  plugins: [inferAdditionalFields<AppAuth>()],
});
```

## Testing

`bun test` loads `.env.test`:

```bash
# .env.test
BETTER_AUTH_SECRET=0123456789abcdefghijklmnopqrstuvwxyzABCD
BETTER_AUTH_URL=http://localhost:3000
DATABASE_URL=postgres://…/app_test
```

Sign-in is limited per client IP. `app.handle()` has no IP unless you
pass one, and every request without an IP shares one budget, so give
each simulated client its own:

```ts
await app.handle(request, { ip: "203.0.113.1" });
```

Capture emails with a `send` that keeps them:

```ts
const emails: AuthEmail[] = [];
defineAuth({ emailAndPassword: true, email: { send: async (email) => void emails.push(email) } });
```

## Production

- Generate the secret once per environment: `openssl rand -base64 32`.
- Set [`server.clientIp`](../essentials/server.md#client-ip): behind a
  proxy, every client would otherwise share the proxy's rate limit.
- The rate limits are in memory, per process: with several instances,
  each one counts on its own.
- Query strings never reach Lyn's logs, but your proxy's access logs
  may hold reset links: keep them private.
- A sign-up can complete after the client got a `408`; a retry then gets
  the generic duplicate answer.

::: info Not supported yet
- Social sign-in, magic links, email codes, two-factor and passkeys with
  Lyn's defaults (reachable today through `plugins`, without them).
- Role and permission guards, organizations, API keys.
- Translated or custom email templates.
- A shared rate-limit store for several instances.
:::
