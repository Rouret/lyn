---
id: ERRORS
from: [USAGE]
paths: [src/error.ts, src/index.ts, docs/essentials/errors.md, examples/feedback-board/src]
verify: NODE_ENV=lyn-test bun test test/lyn-error.test.ts test/usage
verified_sha:
---
# Business errors

## Sub-features
- Public `LynError` class exported from `@rouret/lyn` (LYN-21)

## Access
`import { LynError } from "@rouret/lyn"`, then `throw new LynError(code, status, message, cause?)` in a handler.

## Criteria
- AC-1 A handler throwing `new LynError("POST_NOT_FOUND", 404, "Post not found")` answers 404, `Content-Type: application/json`, body `{ code, message }`, with `X-Request-Id`.
- AC-2 The fourth argument `cause` is sent as the body's `cause`.
- AC-3 Headers set on `error.headers` before throwing are on the response.
- AC-4 A `LynError` with a status outside 400–599 answers a generic 500 with no detail.
- AC-5 `LynError` is a typed public class usable in user code (`test/types.test.ts`): `instanceof Error`, readonly `code: string`, `status: number` and `headers: Headers`, `message` required.
- AC-6 The example throws `LynError` (no `httpError`, no `TODO(lyn) no-public-lyn-error`), the usage gap is a plain test, and the docs teach `LynError` instead of duck typing.

## Driving
1. `NODE_ENV=lyn-test bun test test/lyn-error.test.ts` (verified)
Evidence: each AC test passes through `createTestClient`.

## Integration
Recipe: CLAUDE.md, "Request lifecycle" (`handleError`) and "Known gaps".

## Pitfalls
- The duck-typed path (`isLynError: true`) must keep working for existing users.
