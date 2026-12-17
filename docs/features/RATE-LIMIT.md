---
id: RATE-LIMIT
from: []
paths: [src/features/rate-limit.ts]
verify: NODE_ENV=lyn-test bun test test/rate-limit.test.ts test/rate-limit-ipv6.test.ts
verified_sha:
---
# Rate limit

## Sub-features
- Fixed window per client, in memory, 429 with `Retry-After`
- Default key groups IPv6 clients by /64 (LYN-29)

## Access
`new Lyn({ rateLimit: { max, windowMs?, key?, skip? } })`.

## Criteria
- AC-1 With `rateLimit: { max: 2 }` and the default key, 3 requests from 3 IPv6 addresses of one /64: the third answers 429 with `Retry-After`.
- AC-2 Two IPv6 addresses in different /64 prefixes have separate counters.
- AC-3 IPv4 clients, and IPv4-mapped IPv6 addresses (`::ffff:a.b.c.d`), are keyed by their exact IPv4 address.
- AC-4 Compressed and expanded spellings of addresses in one /64 share a counter.
- AC-5 A custom `key` still receives the full `ip` in its `ClientInfo`.
- AC-6 The rate-limit docs describe the /64 grouping and drop it from the known limits.

## Driving
1. `test/rate-limit-ipv6.test.ts` through `app.handle(request, { ip })` (unverified: to prove)
Evidence: requests from one /64 share a counter; IPv4 and other prefixes do not.

## Integration
Recipe: CLAUDE.md, section "Rate limit".

## Pitfalls
- `app.handle()` without `ip` is never limited by the default key.
