---
id: CORS
from: []
paths: [src/features/cors.ts, src/features/auth.ts, src/index.ts, src/types.ts]
verify: NODE_ENV=lyn-test bun test test/cors.test.ts test/cors-env.test.ts test/types.test.ts
verified_sha:
---
# CORS

## Sub-features
- CORS headers on every response, preflight included
- `cors` built from the typed env (LYN-26)

## Access
Constructor option `cors: CorsConfig | ((env) => CorsConfig)`, where `env` is the typed `app.env`.

## Criteria
- AC-1 With `cors: (env) => ({ origin: env.allowedOrigins.split(",") })`, an `Origin` listed in the variable gets `Access-Control-Allow-Origin`, another gets none.
- AC-2 The function receives the typed `app.env` (declared keys and `nodeEnv`); an undeclared key or a return that is not a `CorsConfig` is a type error.
- AC-3 A function returning `origin: "*"` with `credentials` throws the same error as the object form.
- AC-4 With `auth`, a function returning `origin: "*"` or no `credentials` throws the same `LynAuthError` as the object form.
- AC-5 The feedback-board example builds `cors` from its typed env; no `TODO(lyn) LYN-26` left.

## Driving
1. `NODE_ENV=lyn-test bun test test/cors-env.test.ts` (verified)
Evidence: the CORS headers of a real app built from an env variable, and the construction errors.

## Integration
Recipe: CLAUDE.md, sections "Features" and "CORS".

## Pitfalls
- The function runs once per app, after the env is parsed, though the cors feature and auth's checks both read it (test "calls the function once when auth also reads it").
- The cors error is reported before auth's for `origin: "*"` with `credentials` (test "reports the cors error before the auth error").
