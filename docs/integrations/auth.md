---
description: "Sign-up, sign-in, sessions, social sign-in, passkeys, roles, organizations and API keys with better-auth."
---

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

::: tip New to auth in Lyn?
[User accounts in five minutes](../guides/user-accounts.md) goes from an
empty folder to sign-up, sign-in and a protected route.
:::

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
| `BETTER_AUTH_SECRETS` | Optional. Rotates the secret, see [Rotating the secret](#rotating-the-secret). |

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

## Sign-in methods

Turn on the methods your app offers. Each one is `true`, or an options
object where shown:

```ts
defineAuth({
  emailAndPassword: true,
  social: { google: true, github: { scope: ["read:user"] }, apple: true },
  magicLink: true,
  emailOtp: true,
  twoFactor: true,
  passkey: true,
  bearer: true,
  rejectBreachedPasswords: true,
  email: { send: sendEmail },
});
```

Run `lyn auth generate`, then migrate, after turning one on: most add
tables or columns.

| Option | Adds |
| --- | --- |
| `social` | OAuth sign-in. `clientId` and `clientSecret` come from `<PROVIDER>_CLIENT_ID` and `<PROVIDER>_CLIENT_SECRET` (`GOOGLE_CLIENT_ID`…), checked with your other variables, unless you pass them |
| `magicLink` | `POST /api/auth/sign-in/magic-link` emails a sign-in link |
| `emailOtp` | `POST /api/auth/email-otp/send-verification-otp` emails a 6-digit code, `POST /api/auth/sign-in/email-otp` signs in with it |
| `twoFactor` | TOTP (your `appName` is the issuer), backup codes and email codes as a second step |
| `passkey` | WebAuthn passkeys for the host of `BETTER_AUTH_URL` |
| `bearer` | `Authorization: Bearer <token>` for mobile apps and CLIs. Sign-in returns the token in the `set-auth-token` header |
| `rejectBreachedPasswords` | Refuses passwords found in public breaches, through [Have I Been Pwned](https://haveibeenpwned.com/API/v3#PwnedPasswords). Only the first 5 characters of the password's SHA-1 leave your server |

### Linking accounts

When someone signs in with a provider using an email that already has an
account, the two are linked only if both sides proved the email: the
provider says it is verified, and the existing account verified it too.
An attacker who signs up first with someone else's email can't take over
their account that way.

Microsoft (Entra ID) lets tenant admins set any email, so a Microsoft
sign-in never counts as a verified email unless the `xms_edov` claim
says so.

`accountLinking.trustedProvidersWithoutVerifiedEmail` links even without
the provider's proof. Only use it for providers you control.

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
Sessions from a bearer token or an API key are not cookies: they skip
this check.

::: warning
Only routes with `auth` get this check. A route that reads the session
itself with `auth.api.getSession()` must protect its writes on its own.
:::

### Roles

With `admin: true`, users have a `role` (`"user"` by default), and
`{ auth: { role } }` refuses the others with `403 FORBIDDEN`:

```ts
.get("/admin/users", ({ db }) => listUsers(db), { auth: { role: "admin" } })
```

Give the first admin their role from the command line:

```bash
bunx lyn auth promote ada@acme.com          # role "admin"
bunx lyn auth promote bob@acme.com editor
```

After that, admins manage roles, bans and impersonation through
[better-auth's admin endpoints](https://www.better-auth.com/docs/plugins/admin).

### Organizations

With `organization`, users create organizations, invite members and give
them roles (`owner`, `admin`, `member`). A permission guard checks the
member's role in one organization:

```ts
.delete("/orgs/:id/projects", ({ organizationId, db }) => deleteProjects(db, organizationId), {
  params: z.object({ id: z.string() }),
  auth: {
    permission: { organization: ["delete"] },
    organization: { param: "id" },
  },
})
```

`organization` says where the id is: `"active"` (the session's active
organization), `{ param }`, `{ query }` or `{ body }`. TypeScript only
accepts keys of your schemas; without a params schema, `{ param }` takes a
`:name` of the path. The handler gets the checked id as
`organizationId`.

| Caller | Answer |
| --- | --- |
| no session | `401 UNAUTHORIZED` |
| not a member of that organization | `404 NOT_FOUND`, the same as a missing route, so ids can't be probed |
| member without the permission | `403 FORBIDDEN` |

Invitations are emailed when you give the page of your front end that
accepts them:

```ts
defineAuth({ organization: { invitationURL: "https://app.acme.com/invite" } }); // ?id=… is appended
```

Role and permission guards always read the database, even with
`session.cacheSeconds`.

### API keys

With `apiKey: true`, users create keys through
[better-auth's endpoints](https://www.better-auth.com/docs/plugins/api-key),
and a request with an `x-api-key` header acts as the key's owner on every
guarded route of your app. A key never works on the auth endpoints
(`/api/auth/*`): there Lyn removes the key headers, so a leaked key cannot
create other keys or act on the account. Manage keys from a signed-in
session. `apiKeyHeaders` reads the key from other headers:

```ts
auth: defineAuth({ apiKey: { apiKeyHeaders: "x-acme-key" } }) // or ["x-a", "x-b"]
```

Browsers send a custom header only when it is listed in
`cors.allowedHeaders`.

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
| `kind` | `"verify-email"`, `"reset-password"`, `"magic-link"`, `"email-otp"`, `"change-email"`, `"delete-account"` or `"organization-invitation"` |
| `to`, `subject` | The subject has no line breaks |
| `text`, `html` | Every value in `html` is escaped |
| `url` | The link to follow, for every kind but `email-otp` |
| `otp` | The code, for `email-otp` |

Emails are sent in the background: the response doesn't wait, and
`stop()` waits up to 10 seconds for the ones still pending. A failed
send is logged, without the link.

In development, without `email.send`, emails are logged instead, link
or code included. Elsewhere `email.send` is required.

### Language and your own emails

The built-in emails exist in English and French:

```ts
email: { send: sendEmail, locale: "fr" }
```

Replace any of them with `templates`. A template receives the values and
the request, to read `Accept-Language`. Build `html` with the `html` tag,
which escapes every value; without `html`, it is made from `text`:

```ts
import { defineAuth, html } from "@rouret/lyn/auth";

defineAuth({
  email: {
    send: sendEmail,
    templates: {
      "magic-link": ({ appName, url, expiresInMinutes, request }) => ({
        subject: `Sign in to ${appName}`,
        text: `Sign in: ${url} (valid ${expiresInMinutes} minutes)`,
        html: html`<a href="${url}">Sign in to ${appName}</a>`,
      }),
    },
  },
});
```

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
  social: {},                     // see Sign-in methods
  organization: { invitationURL: "https://app.acme.com/invite" },
  admin: true,
  apiKey: true,
  jwt: true,                      // JWKS at /api/auth/jwks, JWTs for other services
  accountLinking: { trustedProvidersWithoutVerifiedEmail: [] },
  rateLimitStorage: "memory",     // or "database", shared by every instance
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

For anything the options above don't cover, `plugins` takes any
[better-auth plugin](https://www.better-auth.com/docs/concepts/plugins),
imported from `@rouret/lyn/auth`. Their fields are typed on `user` and
`session`:

```ts
import { defineAuth, username } from "@rouret/lyn/auth";

export const authConfig = defineAuth({ emailAndPassword: true, plugins: [username()] });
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
| Rate limits | sign-in and second factor 5 per minute; sign-up, password reset, magic links, codes, verification emails and organization invitations 3 per minute; 100 per 10 seconds otherwise; per client IP |
| OAuth tokens | encrypted in the database |
| Ids | UUIDs |
| Logs | sign-up, sign-in, sign-out, reset and revocations, with ids only; emails in better-auth's own messages are redacted. Auth requests are logged as `/api/auth/*`: some paths hold a token |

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

## Rotating the secret

To change `BETTER_AUTH_SECRET` without signing everyone out, list the
secrets in `BETTER_AUTH_SECRETS`, newest first, each with a version:

```bash
BETTER_AUTH_SECRETS=2:<new secret>,1:<old secret>
```

New data uses the first one; data from the older ones still reads. Each
needs 32 characters. Keep `BETTER_AUTH_SECRET` set too.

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
  each one counts on its own. Set `rateLimitStorage: "database"` to share
  them.
- Query strings never reach Lyn's logs, but your proxy's access logs
  may hold reset links: keep them private.
- A sign-up can complete after the client got a `408`; a retry then gets
  the generic duplicate answer.

::: info Not supported yet
- Redis as rate-limit storage.
- Acting as an OAuth or OpenID provider, enterprise SSO (reachable through
  `plugins`, without Lyn's defaults).
- Built-in emails in languages other than English and French.
:::
