---
description: "Start and stop the server, choose who can reach it, set body and time limits, and run requests without a server."
---

# Server

An app does nothing until you start it. This page covers `listen()`,
`stop()`, who may reach the server, and the limits every request gets.

```ts
import { Lyn } from "@rouret/lyn";

const app = await new Lyn().get("/", () => "ok").listen(3000);

app.url;          // "http://127.0.0.1:3000"
await app.stop();
```

## Starting

`listen(port?)` runs the startup checks, such as the
[database connection](../integrations/database.md#startup-and-shutdown),
then starts serving. It returns a promise of the app.

- Without a port, Bun picks a free one. Read it from `app.url`.
- If a check fails, `listen()` rejects and nothing is served.
- `app.url` throws before `listen()`.
- Lyn prints its logo on start. Hide it with `start: { hideLynLogo: true }`.

## Who can reach it

By default the server only accepts connections from **this machine**
(`127.0.0.1`). It is the safe choice for development.

To accept connections from the network, in a container or on a server,
bind every interface and list the domain names you serve:

```ts
new Lyn({
  server: {
    hostname: "0.0.0.0",
    allowedHosts: ["api.example.com"],
  },
});
```

| Option | Default | Effect |
| --- | --- | --- |
| `server.hostname` | `"127.0.0.1"` | The interface `listen()` binds. `"0.0.0.0"` and `"::"` mean every interface |
| `server.allowedHosts` | `127.0.0.1`, `localhost`, `::1` | The names accepted in the `Host` header, on top of the defaults |

While the server is running, a request whose `Host` header is not allowed
gets `400 INVALID_HOST`. This blocks DNS rebinding: a malicious page
can't use a visitor's browser to reach your local API. Only the name is
checked, with or without a port. The bind address is allowed for you,
unless it is a wildcard.

With `"0.0.0.0"`, `app.url` stays a loopback URL, because `0.0.0.0` is
not an address you can request.

## Client IP

`ctx.ip`, the [rate limit](../configuration/rate-limiting.md) and
[auth](../integrations/auth.md) need the client IP. By default it is the
address of the connection. Behind a proxy or a load balancer, that is the
proxy's: say where the real one is.

```ts
new Lyn({ server: { clientIp: { header: "x-forwarded-for", hops: 1 } } });
```

| `server.clientIp` | When |
| --- | --- |
| `"socket"` (default) | Clients connect to Bun directly |
| `{ header: "x-forwarded-for", hops: n }` | `n` proxies in front of the app, each appending to `X-Forwarded-For` (Railway, Render, Nginx: usually `1`) |
| `{ header: "fly-client-ip" }`, `"cf-connecting-ip"`, `"x-real-ip"`… | A proxy that sets a single-value header |

With `hops`, Lyn reads the `n`-th address from the right: the left part
of the header comes from the client and can be forged. Name a header only
if your proxy sets it, or anyone can choose their IP. When the header is
missing, the connection address is used.

With auth, `server.clientIp` is required outside development.

Lyn passes the IP to better-auth in an `x-lyn-client-ip` header on the auth
endpoints only. It removes that header from every incoming request, so a
client cannot set it, even when a handler passes `request.headers` to
`auth.api`.

## Limits

Every request gets two limits:

| Option | Default | When it is exceeded |
| --- | --- | --- |
| `server.maxBodyBytes` | `1048576` (1 MiB) | `413 PAYLOAD_TOO_LARGE`, before the body is parsed |
| `server.requestTimeoutMs` | `30000` (30 seconds) | `408 REQUEST_TIMEOUT` |

```ts
new Lyn({
  server: {
    maxBodyBytes: 64 * 1024,  // 64 KiB
    requestTimeoutMs: 10_000, // 10 seconds
  },
});
```

The timeout covers reading the body and running the handler. Lyn can't
interrupt your code, but it aborts the handler's
[`signal`](handlers.md#timeouts-and-cancellation) and, with a database,
Postgres cancels the running query.

## Security headers

Every response, errors included, carries headers that tell browsers to
lock it down:

| Header | Value |
| --- | --- |
| `X-Content-Type-Options` | `nosniff` |
| `Referrer-Policy` | `no-referrer` |
| `X-Frame-Options` | `DENY` |
| `Content-Security-Policy` | `default-src 'none'; frame-ancestors 'none'` |
| `Strict-Transport-Security` | `max-age=31536000; includeSubDomains`, only when `NODE_ENV` is not `development` or `test` |

A header your handler sets wins. To serve HTML, set your own
`Content-Security-Policy`:

```ts
app.get("/", ({ set }) => {
  set.headers.set("Content-Type", "text/html; charset=utf-8");
  set.headers.set("Content-Security-Policy", "default-src 'self'");
  return "<h1>Hello</h1>";
});
```

## Stopping

`stop()` stops the server, then closes the database connection.

Lyn calls it for you when the process receives `SIGINT` (Ctrl+C) or
`SIGTERM` (`docker stop`, Kubernetes), then lets the process exit. If
your code listens to that signal too, Lyn still stops the app but leaves
the exit to you.

## Without a server

`app.handle(request, { ip? })` runs a standard `Request` through the app
and returns the `Response`, without opening a port. `ip` stands for the
client IP the server would resolve. The server calls it for
every request, so the behaviour is identical. It is how you
[test](../guides/testing.md) an app.

```ts
const response = await app.handle(new Request("http://localhost/"));
await response.text(); // "ok"
```

`handle()` does not check `Host`: you built the request yourself.

You can run several `Lyn` apps in the same process.
