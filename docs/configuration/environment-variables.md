---
description: "Declare environment variables, checked and typed when the app starts."
---

# Environment variables

Lyn reads and checks your environment variables **once, in `new Lyn()`**.
If one is missing or invalid, the app doesn't start, so it can never run
with a broken configuration.

## Declaring variables

Each entry maps a key of your choice to a variable name and a type:

```ts
const app = new Lyn({
  env: {
    port:   { name: "PORT",    type: "number" },
    apiKey: { name: "API_KEY", type: "string" },
    debug:  { name: "DEBUG",   type: "boolean" },
  },
});
```

| `type` | Accepted values | You get |
| --- | --- | --- |
| `"string"` | any non-blank value | `string` |
| `"number"` | a number, spaces around it ignored (`" 42 "`, `-1.5`) | `number` |
| `"boolean"` | exactly `true`, `false`, `1` or `0` | `boolean` |
| `"url"` | an `http` or `https` URL | `string` |

Every declared variable is required, unless you add `optional: true`: it
is then `undefined` when missing. A blank value (`PORT=`) counts as
missing, so it can't silently become `0` or `""`.

`minLength` refuses shorter values, for secrets:

```ts
env: {
  sessionKey: { name: "SESSION_KEY", type: "string", minLength: 32 },
  sentryDsn:  { name: "SENTRY_DSN",  type: "url", optional: true },
}
```

`NODE_ENV` is always required, in addition to your own variables.

::: tip .env files
Bun loads `.env`, `.env.local` and `.env.<NODE_ENV>` automatically. Keep
your values there.
:::

## Default values

`default` gives the value to use when the variable is missing. It is typed
by `type`: a number for `"number"`, a boolean for `"boolean"`, a string
for `"string"` and `"url"`. The variable is then never `undefined` on
`app.env`, even with `optional: true`.

```ts
env: {
  port:  { name: "PORT",  type: "number",  default: 3000 },
  debug: { name: "DEBUG", type: "boolean", default: false },
}
```

A blank value (`PORT=`) counts as missing, so it takes the default. An
invalid value (`PORT=abc`) is still refused: the default never hides a
typo.

## Reading the values

The parsed values are on `app.env`, typed from your declaration:

```ts
app.env.port;     // number
app.env.debug;    // boolean
app.env.nodeEnv;  // string, the value of NODE_ENV
app.env.other;    // type error: not declared
```

## When something is wrong

`new Lyn()` throws a `LynEnvError` that lists every problem at once:

```
LynEnvError: Invalid environment variables:
  - API_KEY: missing
  - PORT: expected a number
```

The values themselves are never printed, since they may be secrets. For
the other rules on secrets, see
[Keep secrets secret](../guides/best-practices.md#keep-secrets-secret).

Left uncaught, the error stops the process. You can also catch it:

```ts
import { Lyn, LynEnvError } from "@rouret/lyn";

try {
  new Lyn({ env: { port: { name: "PORT", type: "number" } } });
} catch (error) {
  if (error instanceof LynEnvError) reportToMonitoring(error.message);
  throw error;
}
```
