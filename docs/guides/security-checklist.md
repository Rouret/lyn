---
description: "What Lyn secures by default, and what is left to you before going live."
---

# Security checklist

Lyn locks down a lot by default. Some things only you can do. Go through
both lists before you ship.

## What Lyn does for you

- [x] While the server listens, a `Host` outside `server.allowedHosts` gets `400 INVALID_HOST`, see [Who can reach it](../essentials/server.md#who-can-reach-it)
- [x] Bodies are capped at 1 MiB by default (`server.maxBodyBytes`), see [Limits](../essentials/server.md#limits)
- [x] Requests time out after 30 seconds by default (`server.requestTimeoutMs`), see [Limits](../essentials/server.md#limits)
- [x] With a database, Postgres cancels any query that outlives the request timeout, see [Statement timeout](../integrations/database.md#statement-timeout)
- [x] An unexpected error answers a generic `500`, with no details, see [Unexpected errors](../essentials/errors.md#unexpected-errors)
- [x] Every response carries `X-Content-Type-Options`, `Referrer-Policy`, `X-Frame-Options` and `Content-Security-Policy`, plus `Strict-Transport-Security` outside development, see [Security headers](../essentials/server.md#security-headers)
- [x] With auth, routes declaring `auth` refuse cookie writes from an untrusted `Origin`, see [Cross-site requests](../integrations/auth.md#cross-site-requests)
- [x] With API keys, a key only works on your guarded routes, never on the auth endpoints, see [API keys](../integrations/auth.md#api-keys)
- [x] With auth, passwords are hashed with argon2id, see [What Lyn sets for you](../integrations/auth.md#what-lyn-sets-for-you)
- [x] Lyn's logs never hold environment values, bodies, query strings or SQL parameters, see [Keep secrets secret](best-practices.md#keep-secrets-secret)
- [x] With auth, emails are redacted from better-auth's logs, see [What Lyn sets for you](../integrations/auth.md#what-lyn-sets-for-you)
- [x] An incoming `x-lyn-client-ip` header is removed from every request, so a client cannot choose the IP better-auth records, see [Client IP](../essentials/server.md#client-ip)
- [x] With auth, sign-in is limited to 5 per minute and every endpoint that sends an email, organization invitations included, to 3 per minute, per client IP, see [What Lyn sets for you](../integrations/auth.md#what-lyn-sets-for-you)
- [x] With auth, a short or placeholder `BETTER_AUTH_SECRET` is refused; outside development, so are an `http` `BETTER_AUTH_URL` and a missing `server.clientIp`, see [Environments](../integrations/auth.md#environments)

## What you must do

- [ ] Generate a strong auth secret per environment, and rotate it, see [Rotating the secret](../integrations/auth.md#rotating-the-secret)
- [ ] Behind a proxy, set `server.clientIp`, see [Client IP](../essentials/server.md#client-ip)
- [ ] Turn on `rateLimit`, see [Rate limiting](../configuration/rate-limiting.md)
- [ ] Restrict CORS to your own origins, see [CORS](../configuration/cors.md)
- [ ] Check access in every route, see [Check access on every route](best-practices.md#check-access-on-every-route)
- [ ] Never return a raw database row, see [Never return a database row](best-practices.md#never-return-a-database-row)
- [ ] Serve the API over `https`, see [Production](production.md#checklist)
