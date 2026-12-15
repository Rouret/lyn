---
id: ENV
from: []
paths: [src/env.ts, src/index.ts, src/types.ts]
verify: NODE_ENV=lyn-test bun test test/env.test.ts test/env-default.test.ts test/types.test.ts
verified_sha:
---
# Typed environment variables

## Sub-features
- Declared variables parsed once in `new Lyn()`, typed on `app.env`
- Default values (LYN-25)

## Access
Constructor option `env: { <key>: { name, type, minLength?, optional?, default? } }`; values on `app.env`.

## Criteria
- AC-1 With `default: 3000` on a `number` variable that is unset or blank, `app.env.<key>` is `3000`.
- AC-2 A value present in the environment wins over the default.
- AC-3 An invalid value still throws `LynEnvError` (`<NAME>: expected …`) when a default exists.
- AC-4 A variable with a default is typed without `undefined`, even with `optional: true`; a default that does not match `type` is a type error.
- AC-5 The feedback-board example takes `PORT` from its env config with a default; no `TODO(lyn) LYN-25` left.

## Driving
1. `NODE_ENV=lyn-test bun test test/env-default.test.ts` (unverified: to prove)
Evidence: the default, the override and the refused invalid value observed on `app.env` of a real app.

## Integration
Recipe: CLAUDE.md, section "Env".

## Pitfalls
- A blank value counts as missing, so it takes the default.
- The default itself is not validated at run time: the types check it.
