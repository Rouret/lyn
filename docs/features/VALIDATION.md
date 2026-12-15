---
id: VALIDATION
from: []
paths: [src/types.ts, src/coerce.ts, src/query.ts, src/params.ts, src/features/openapi.ts]
verify: NODE_ENV=lyn-test bun test test/validation-schemas.test.ts test/usage test/types.test.ts
verified_sha: 39ec587
---
# Common zod schemas in query and params

## Sub-features
- Query and params accept the common zod schemas, typed in the handler (LYN-19)

## Access
`validation.query` and `validation.params` of a route.

## Criteria
- AC-1 A query field may be `z.enum`, a string format (`z.uuid()`, `z.email()`, `z.iso.datetime()`…), and any accepted field with `.optional()` or `.default()`; `ctx.query` is typed from the schema (enum literals, default makes the field required in the handler).
- AC-2 `.default()` fields are coerced like the field they wrap: `?page=2` on `z.number().default(1)` gives `2`, a missing `page` gives `1`.
- AC-3 A query field `z.array(z.string() | z.number() | z.boolean() | z.enum | format)` reads every repeated value as an array, each coerced: `?ids=1&ids=2` gives `[1, 2]`, `?tags=coast` gives `["coast"]`, a missing field is absent (or its default).
- AC-4 A params field may be `z.string()`, `z.number()`, `z.enum` or a string format; an invalid value (bad uuid, value outside the enum) answers 400 `VALIDATION`.
- AC-5 Types still refuse objects, nested arrays, transforms, stacked wrappers (`.default()` over `.optional()`) and arrays of optional elements in query and params.
- AC-6 The OpenAPI document reflects these schemas: a `.default()` query field is not required and carries its `default`, an array query field is documented as an array, a `.optional()` field stays not required, and a params field documents its enum or format.

## Steering
1. `app.handle(new Request(...))` on an app built with `TEST_LYN_CONFIG` (verified)
Proof: status and JSON body of the response, and `tsc --noEmit` on the type cases.

## Integration
Recipe: CLAUDE.md, sections "Typing" (allowed schema shapes) and "Request lifecycle".

## Pitfalls
- A query value that is repeated for a non-array field still reaches zod as an array and fails validation (400), it is not silently truncated.
