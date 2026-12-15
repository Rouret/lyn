# OpenAPI

Lyn can describe your API as an [OpenAPI 3.1](https://spec.openapis.org/oas/v3.1.0)
document, built from your routes and their zod schemas. Point Swagger UI,
Scalar, Postman or a client generator at it: there is nothing to write by
hand and nothing to keep in sync.

```ts
const app = new Lyn({
  openapi: { info: { title: "Shop", version: "1.0.0" } },
})
  .get("/products/:id", ({ params }) => findProduct(params.id), {
    params: z.object({ id: z.number() }),
  })
  .post("/products", ({ body }) => createProduct(body), {
    body: z.object({ name: z.string(), price: z.number() }),
  });
```

`GET /openapi.json` now answers the document. Without the `openapi`
option, no such route exists.

## What is documented

Every route you declare, with:

- its path, `:id` written as `{id}`;
- each path parameter, required, typed from `params`;
- each query parameter from `query`, required unless the field is
  `.optional()`;
- the JSON request body from `body`, as JSON Schema;
- the default success status of the method (`200` for GET and PUT, `201`
  for POST, `204` for DELETE).

The document route itself and the authentication routes are not listed.
Error responses and response bodies are not described yet.

## Options

| Option | What it does |
| --- | --- |
| `info.title`, `info.version` | Name and version of your API, shown by documentation tools |
| `path` | Where the document is served, default `/openapi.json` |

```ts
new Lyn({ openapi: { path: "/docs/spec.json", info: { title: "Shop", version: "1.0.0" } } });
```

The path is reserved: declaring a route on it throws at startup.
