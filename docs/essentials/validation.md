---
description: "Validate body, params, query and the response with Zod schemas, and get typed handlers."
---

# Validation

Pass Zod schemas as the third argument of a route. Lyn checks the request
before calling your handler, and types the handler from the schemas.

```ts
import { Lyn, z } from "@rouret/lyn";

new Lyn().put(
  "/users/:id",
  ({ params, body, query }) => {
    params.id;     // string
    body.email;    // string
    query.notify;  // boolean
    return { ok: true };
  },
  {
    params: z.object({ id: z.string() }),
    body: z.object({ email: z.email() }),
    query: z.object({ notify: z.boolean() }),
  }
);
```

Lyn checks the **body, then params, then query**. The first failure stops
the request with a `400` (see [Errors](errors.md)).

::: tip Validate everything
Give every route a schema for each input it reads, and bound every
string and array. See
[Validate every input](../guides/best-practices.md#validate-every-input).
:::

::: tip
Use the `z` exported by `@rouret/lyn` rather than installing Zod yourself, so your
schemas match Lyn's Zod version (Zod 4).
:::

## Body

Any Zod schema works. The whole Zod feature set applies: refinements,
defaults, transforms. Async refinements work on `body`, `params` and `query`,
for checks such as "this email is already taken": a failed one answers
`400 VALIDATION` like any other rule.

```ts
.post("/users", ({ body }) => body, {
  body: z.object({
    name: z.string().min(1),
    age: z.number().int().positive().optional(),
  }),
})
```

The body must be JSON, sent with a `Content-Type` of `application/json`
or any `+json` type (`application/merge-patch+json`…). Lyn checks, in order:

| Situation | Response |
| --- | --- |
| No body, or an empty one | `400 NO_BODY` |
| `Content-Type` missing or not JSON | `415 UNSUPPORTED_MEDIA_TYPE` |
| The body is larger than [`server.maxBodyBytes`](server.md#limits) (1 MiB) | `413 PAYLOAD_TOO_LARGE` |
| The body is not valid JSON | `400 INVALID_JSON` |
| The body doesn't match the schema | `400 VALIDATION` |

::: warning curl needs the header
`curl -d` alone sends `application/x-www-form-urlencoded`, which gets a `415`:

```bash
curl -H "Content-Type: application/json" -d '{"name":"Ada"}' localhost:3000/users
```
:::

`.get()` routes can't have a body schema.

## Params

Without a schema, `params` holds every `:name` of the path as a string.
To convert or check them, declare a `z.object` whose fields are
`z.string()`, a string format such as `z.uuid()`, `z.number()` or
`z.enum()`; numbers are converted before validation.

```ts
.get("/users/:userId/posts/:slug", ({ params }) => getPost(params.userId, params.slug), {
  params: z.object({
    userId: z.number().int().positive(), // "42" → 42, "abc" → 400
    slug: z.string().min(3),             // "007" stays "007"
  }),
})

.get("/events/:kind/:id", ({ params }) => getEvent(params.kind, params.id), {
  params: z.object({
    kind: z.enum(["talk", "workshop"]), // "meetup" → 400
    id: z.uuid(),                       // "not-a-uuid" → 400
  }),
})
```

Each key of the schema must be a `:param` of the path. With a literal
path, a typo is a type error; it is also caught when the route is registered, not on the first
request:

```ts
new Lyn().get("/users/:id", handler, {
  params: z.object({ userId: z.string() }),
});
// Error: Params schema of GET /users/:id declares "userId", which is not a param of the path
```

With a schema, parameters you don't declare are not on `params`.

## Query

Declare the query string with a `z.object` whose fields are
`z.string()`, a string format such as `z.uuid()` or `z.iso.datetime()`,
`z.number()`, `z.boolean()`, `z.enum()`, or a `z.array()` of one of them.
Any field may be `.optional()` or have a `.default()`; `query` is typed
from the schema, so a field with a default is always set in the handler.

```ts
.get("/search", ({ query }) => search(query.q, query.sort, query.page), {
  query: z.object({
    q: z.string(),
    sort: z.enum(["relevance", "date"]).optional(),
    page: z.number().int().default(1),
  }),
})
```

```bash
curl "localhost:3000/search?q=bun&page=2"
# query = { q: "bun", page: 2 }
curl "localhost:3000/search?q=bun"
# query = { q: "bun", page: 1 }
```

Values are converted to the field's type before validation:

| Field | Accepted values |
| --- | --- |
| `z.string()` | anything, kept as is |
| `z.number()` | a plain decimal, such as `42`, `-1.5` or `.5`. Hex (`0x10`), exponents (`1e2`) and blanks fail |
| `z.boolean()` | `true` / `1` and `false` / `0`; anything else fails |

An array field reads every value of its key, each converted like the
element type:

```ts
query: z.object({ ids: z.array(z.number()), tags: z.array(z.string()).optional() })
// ?ids=1&ids=2&tags=coast → { ids: [1, 2], tags: ["coast"] }
// ?ids=3                  → { ids: [3] }
```

A request gets `400 VALIDATION` when a required key is missing, a value
has the wrong type, a key that is not an array field is sent twice
(`?tag=a&tag=b` on `z.string()`) or a refinement fails.

- Keys not in the schema are ignored.
- An optional key that isn't sent is absent from `query`
  (`"page" in query` is `false`); a key with a `.default()` gets its
  default.

## Response

A `response` schema checks what the handler returns, and types it: a
returned value that doesn't match the schema's input is a type error.

```ts
const publicUser = z.object({ id: z.uuid(), email: z.email() });

app.get(
  "/users/:id",
  async ({ db, params }) => {
    const [user] = await db.select().from(users).where(eq(users.id, params.id));
    return user!; // { id, email, passwordHash }
  },
  { response: publicUser }
);
// → { "id": "…", "email": "ada@example.com" }
```

The client receives the parsed value:

- keys an object schema doesn't declare are removed, so a column you
  forgot to leave out is never sent;
- transforms run, so `z.date().transform((date) => date.getTime())`
  sends a number.

`set.status` and `set.headers` still apply. A returned `Response` is
sent as is, without the schema.

A value the schema rejects is a bug in the handler, not in the request:
the client gets the same `500 INTERNAL_SERVER_ERROR` as any unexpected
error, and the log line lists where the value failed (the keys and the
Zod issue codes), never the values.

::: info Not supported yet
- Validating headers and cookies.
- Async refinements and transforms in a `response` schema.
- Objects and nested arrays in the query string.
:::
