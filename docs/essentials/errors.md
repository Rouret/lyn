---
description: "The JSON error format, every error code, and how to send your own errors."
---

# Errors

## The error format

Every error Lyn sends has the same JSON shape:

```json
{
  "code": "VALIDATION",
  "message": "Bad Request",
  "cause": [
    {
      "expected": "string",
      "code": "invalid_type",
      "path": ["name"],
      "message": "Invalid input: expected string, received undefined"
    }
  ]
}
```

- `code`: a stable identifier your client can test.
- `message`: a human-readable explanation.
- `cause`: extra details, when there are some. For `VALIDATION`, the list
  of Zod issues. The `pattern` field is left out: it is the regular
  expression your schema uses, and clients do not need it.

## Error codes

| Code | Status | When |
| --- | --- | --- |
| `INVALID_HOST` | `400` | `listen()` received a `Host` header that is not allowed |
| `UNAUTHORIZED` | `401` | The route has `auth: true` and the request has no valid session. See [Authentication](../integrations/auth.md#protecting-routes) |
| `FORBIDDEN`, `CSRF` | `403` | Refused by an auth rule. `CSRF`: a cookie-authenticated write from an untrusted origin |
| `VALIDATION` | `400` | The body, params or query don't match their schema, or a database query got a missing or malformed value |
| `NO_BODY` | `400` | A body schema is declared, but no body was sent |
| `INVALID_JSON` | `400` | The body is not valid JSON |
| `PAYLOAD_TOO_LARGE` | `413` | The JSON body is larger than `server.maxBodyBytes` (default 1 MiB) |
| `REQUEST_TIMEOUT` | `408` | The request took longer than `server.requestTimeoutMs` (default 30 seconds) |
| `TOO_MANY_REQUESTS` | `429` | The client went over the [rate limit](../configuration/rate-limiting.md). `Retry-After` gives the seconds to wait |
| `UNSUPPORTED_MEDIA_TYPE` | `415` | A body schema is declared, but the `Content-Type` is not JSON |
| `NOT_FOUND` | `404` | No route has this path |
| `METHOD_NOT_ALLOWED` | `405` | The path exists, but not for this method. The `Allow` header lists the valid ones |
| `CONFLICT` | `409` | A database query broke a unique or foreign key constraint. See [Database errors](../integrations/database.md#database-errors) |
| `INTERNAL_SERVER_ERROR` | `500` | Your handler threw an unexpected error |

## Unexpected errors

If a handler throws, the client gets a generic `500`. The real error is
logged on the server with the request id, and is **never** sent to the
client:

```ts
.get("/boom", () => {
  throw new Error("db password is wrong");
})
```

```json
{ "code": "INTERNAL_SERVER_ERROR", "message": "Internal Server Error" }
```

## Sending your own errors

Declare your errors once with `ErrorBuilder`, then throw them from any
handler with `.build()`:

```ts
import { ErrorBuilder } from "@rouret/lyn";

const UserNotFound = ErrorBuilder.notFound("USER_NOT_FOUND", "User not found");

.get(
  "/users/:id",
  ({ params }) => {
    const user = users.find((user) => user.id === params.id);
    if (!user) throw UserNotFound.build();
    return user;
  },
  { params: z.object({ id: z.string() }) }
)
```

```json
{ "code": "USER_NOT_FOUND", "message": "User not found" }
```

Each common status has a shortcut taking the `code` and the `message`:

| Shortcut | Status |
| --- | --- |
| `ErrorBuilder.badRequest` | `400` |
| `ErrorBuilder.unauthorized` | `401` |
| `ErrorBuilder.forbidden` | `403` |
| `ErrorBuilder.notFound` | `404` |
| `ErrorBuilder.conflict` | `409` |
| `ErrorBuilder.tooManyRequests` | `429` |

For any other status, start from `ErrorBuilder.status()` and add the code
and the message, in any order:

```ts
const Teapot = ErrorBuilder.status(418).code("TEAPOT").message("I am a teapot");
```

`.build()` is a type error until the code, the status and the message
are all set.

### Adding details when you throw

A builder never changes: each step returns a new one. So a declared error
is a safe starting point. Derive from it at the throw site to change the
message, add a `cause` sent in the body, or add headers:

```ts
const Busy = ErrorBuilder.status(503).code("BUSY").message("Try again later");

throw Busy.message(`Board ${slug} is busy`)
  .cause({ retryIn: 5 })
  .header("Retry-After", "5")
  .build();
```

```json
{ "code": "BUSY", "message": "Board roadmap is busy", "cause": { "retryIn": 5 } }
```

`Busy` itself is unchanged, and each `.build()` creates a new error.
Calling `.header` twice with the same name sends both values.

### Statuses must be errors

The status must be an integer from `400` to `599`. Any other value throws
a `LynConfigError` where the error is declared, so a mistake shows up at
startup, not on a request.

Keep messages for humans: no SQL, paths or other users' data. See
[Keep errors boring](../guides/best-practices.md#keep-errors-boring).
