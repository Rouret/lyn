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

- its path, `:id` written as `{id}`, and a trailing `*` as `{wildcard}`
  (a string path parameter named `wildcard`);
- each path parameter, required, typed from `params`;
- each query parameter from `query`, required unless the field is
  `.optional()` or has a `.default()`;
- the JSON request body from `body`, as JSON Schema; a field with
  `.default()` is optional, since the client may leave it out;
- the default success status of the method (`200` for GET, PUT and PATCH,
  `201` for POST, `204` for DELETE).

Response bodies are not described. `HEAD` is not listed: every GET route
answers it. The document route itself and the
authentication routes are not listed.

## Errors

Every error answers the same JSON shape, declared once as the `LynError`
schema (`code` and `message` strings, an optional `cause`). A route
documents the errors it can actually return:

| Status | When |
| --- | --- |
| `400` | the route validates a `body`, `params` or `query` |
| `401`, `403` | the route declares `auth: true`, `{ role }` or `{ permission }` |
| `404` | the route's `{ permission }` guard reads an `organization` (a non-member gets a 404) |

## Authentication

With [auth](./auth.md), the document lists how a client
can authenticate, under `components.securitySchemes`:

- `sessionCookie`: the session cookie, under its real name;
- `bearerAuth`: `Authorization: Bearer <token>`, when `bearer` is on;
- `apiKey`: the `x-api-key` header, when `apiKey` is on.

A route with `auth` lists each of them in `security`: any one is enough.
A route with `auth: "optional"` also lists an empty requirement, since it
answers without credentials too, and documents no `401` or `403`: a
missing session runs the handler signed out.

The document is public: no `auth` guard protects it, so anyone who can
reach your API can read it. It contains the name of the session cookie and of
the API key headers, never a secret or a token.

## Options

| Option | What it does |
| --- | --- |
| `info.title`, `info.version` | Name and version of your API, shown by documentation tools |
| `path` | Where the document is served, default `/openapi.json` |

```ts
new Lyn({ openapi: { path: "/docs/spec.json", info: { title: "Shop", version: "1.0.0" } } });
```

The path is reserved: declaring a route on it throws at startup.
