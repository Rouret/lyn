---
id: LIFECYCLE
from: []
paths: [src/index.ts]
verify: NODE_ENV=lyn-test TEST_DATABASE_URL=postgres://lyn:lyn@localhost:54329/lyn_test bun test test/lifecycle.test.ts
verified_sha: a8eccab
---
# Start and stop

## Sub-features
- A failed `listen()` stops the features already started (LYN-32)

## Access
`app.listen()`, `app.stop()`.

## Criteria
- AC-1 With a database and `migrateOnStart` whose migrations fail, when `listen()` rejects, the database pool is closed (a later query on `app.db` fails as after `stop()`).
- AC-2 When a feature's `onStart` fails, `onStop` runs for every feature whose `onStart` succeeded, in reverse order, and for no other.
- AC-3 The rejection is still the original `onStart` error, even if an `onStop` also fails (that one is logged).
- AC-4 No server is started and no shutdown signal listener stays registered after the failure.
- AC-5 When the server cannot start after every `onStart` succeeded (e.g. port in use), every started feature is stopped in reverse order and `listen()` rejects with the server error.
- AC-6 A `listen()` called while a failed one is still cleaning up is refused as already starting.

## Driving
1. `test/lifecycle.test.ts`: AC-1 on the test Postgres, AC-2 to AC-6 with recording features (and a stubbed `Bun.serve` for AC-5) in place of the built-in ones (verified)
Evidence: after a rejected `listen()`, the started features are stopped and nothing keeps the process alive.

## Integration
Recipe: CLAUDE.md, section "Route registration" (`listen()` / `stop()`).

## Pitfalls
- `stop()` after a failed `listen()` must stay safe (it runs every `onStop` again).
