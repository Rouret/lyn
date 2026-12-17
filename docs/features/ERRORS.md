---
id: ERRORS
from: [USAGE]
paths: [src/error.ts, src/error-builder.ts, src/index.ts, docs/essentials/errors.md, examples/feedback-board/src]
verify: NODE_ENV=lyn-test bun test test/lyn-error.test.ts test/types.test.ts test/usage
verified_sha: afc6ff409d5cfa00a59c2d544e289cb7fb9a738b
---
# Business errors

## Sub-features
- `ErrorBuilder`: immutable builder to declare business errors once and throw them with `.build()` (LYN-21)
- Public `LynError` class, returned by `.build()` (LYN-21)

## Access
`import { ErrorBuilder } from "@rouret/lyn"`, declare `const PostNotFound = ErrorBuilder.notFound("POST_NOT_FOUND", "Post not found")`, then `throw PostNotFound.build()` in a handler.

## Criteria
- AC-1 A handler throwing `ErrorBuilder.notFound("POST_NOT_FOUND", "Post not found").build()` answers 404, `Content-Type: application/json`, body `{ code, message }`, with `X-Request-Id`.
- AC-2 A builder started with `ErrorBuilder.status(n)` or `ErrorBuilder.code(c)` and chained with `.code()`, `.status()`, `.message()` in any order answers that status, code and message.
- AC-3 `.cause(value)` is sent as the body's `cause`; each `.header(name, value)` is on the response.
- AC-4 Each step returns a new builder: deriving from a builder never changes it, and each `.build()` returns a new error.
- AC-5 `.status(n)` with `n` not an integer from 400 to 599 throws `LynConfigError` at declaration.
- AC-6 Shortcuts `badRequest`, `unauthorized`, `forbidden`, `notFound`, `conflict`, `tooManyRequests` take `(code, message)` and set 400, 401, 403, 404, 409, 429.
- AC-7 `.build()` only type-checks once code, status and message are set, and returns a `LynError` (exported, `instanceof Error`, readonly `code`, `status`, `headers`).
- AC-8 The example declares its errors with `ErrorBuilder` (no `httpError`, no `TODO(lyn) no-public-lyn-error`), the usage gap is a plain test, and the docs teach `ErrorBuilder` instead of duck typing.

## Driving
1. `NODE_ENV=lyn-test bun test test/lyn-error.test.ts test/types.test.ts test/usage` (verified)
Evidence: each AC test passes through `createTestClient`; AC-7 through `bunx tsc --noEmit`.

## Integration
Recipe: CLAUDE.md, "Request lifecycle" (`handleError`) and "Known gaps".

## Pitfalls
- A header set twice on a builder is appended, not replaced (Set-Cookie, Link): `[ERRORS] a header set twice on the builder sends both values`.
- The duck-typed path (`isLynError: true`) must keep working for existing users.
