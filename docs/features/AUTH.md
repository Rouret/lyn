---
id: AUTH
from: []
paths: [src/auth.ts, src/features/auth.ts, src/index.ts]
verify: NODE_ENV=lyn-test bun test test/auth-hardening.test.ts
verified_sha: c324ea7
---
# Auth

## Sub-features
- Hardening: no emails in logs, client IP header trusted nowhere, invitation rate limit (LYN-33)

## Access
`new Lyn({ database, auth: defineAuth({ … }) })`.

## Criteria
- AC-1 Given a sign-up with an already registered email, then no log line at info or above contains that email.
- AC-2 Given a user route that calls `auth.api.signInEmail({ headers: request.headers })` on a request carrying `x-lyn-client-ip: 1.2.3.4`, then better-auth does not see `1.2.3.4`: the session it creates does not record it (the header is removed from every incoming request, or replaced by the resolved IP).
- AC-3 Given the organization plugin, when a client calls `invite-member` more than the new per-endpoint limit within its window, then it answers 429.
- AC-4 The security checklist page reflects AC-1 to AC-3.

## Driving
1. `test/auth-hardening.test.ts` through `app.handle()` on the test Postgres
Evidence: every info-or-above call on Lyn's root logger and its children, the session row, the 429 status.

## Integration
Recipe: CLAUDE.md, section "Auth".
