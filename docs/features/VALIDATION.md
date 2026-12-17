---
id: VALIDATION
from: []
paths: [src/types.ts, src/coerce.ts, src/query.ts, src/params.ts, src/request.ts, src/features/openapi.ts]
verify: NODE_ENV=lyn-test bun test test/validation-schemas.test.ts test/validation-async.test.ts test/usage test/types.test.ts
verified_sha: 39ec587
---
# Common zod schemas in query and params

## Sub-features
- Query and params accept the common zod schemas, typed in the handler (LYN-19)
- Async refinements in body, params and query (LYN-30)

## Access
`validation.query` and `validation.params` of a route.

## Criteria
- AC-1 A query field may be `z.enum`, a string format (`z.uuid()`, `z.email()`, `z.iso.datetime()`…), and any accepted field with `.optional()` or `.default()`; `ctx.query` is typed from the schema (enum literals, default makes the field required in the handler).
- AC-2 `.default()` fields are coerced like the field they wrap: `?page=2` on `z.number().default(1)` gives `2`, a missing `page` gives `1`.
- AC-3 A query field `z.array(z.string() | z.number() | z.boolean() | z.enum | format)` reads every repeated value as an array, each coerced: `?ids=1&ids=2` gives `[1, 2]`, `?tags=coast` gives `["coast"]`, a missing field is absent (or its default).
- AC-4 A params field may be `z.string()`, `z.number()`, `z.enum` or a string format; an invalid value (bad uuid, value outside the enum) answers 400 `VALIDATION`.
- AC-5 Types still refuse objects, nested arrays, transforms, stacked wrappers (`.default()` over `.optional()`) and arrays of optional elements in query and params.
- AC-6 The OpenAPI document reflects these schemas: a `.default()` query field is not required and carries its `default`, an array query field is documented as an array, a `.optional()` field stays not required, and a params field documents its enum or format.
- AC-7 A body schema with an async refinement that fails answers 400 `VALIDATION` with the refinement's issue in `cause`.
- AC-8 The same refinement passing runs the handler with the parsed body and its normal status.
- AC-9 AC-7 and AC-8 hold for a `query` schema and a `params` schema.
- AC-10 Routes whose schemas are synchronous keep answering without awaiting (`dispatch` returns a `Response`, not a promise).
- AC-11 The validation docs say async refinements are supported on body, params and query.

## Steering
1. `app.handle(new Request(...))` on an app built with `TEST_LYN_CONFIG` (verified)
2. `test/validation-async.test.ts` for async refinements (verified)
Proof: status and JSON body of the response, and `tsc --noEmit` on the type cases.

## Integration
Recipe: CLAUDE.md, sections "Typing" (allowed schema shapes) and "Request lifecycle".

## Pitfalls
- Never `safeParse` a schema that may be async: zod starts the refinement, drops its promise and throws, so the refinement runs twice and a rejection is unhandled (the process exits). Test "a rejecting async refinement runs once and answers 500".
- A query value that is repeated for a non-array field still reaches zod as an array and fails validation (400), it is not silently truncated.
