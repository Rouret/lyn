# CLAUDE.md

Guidance for AI coding agents (Claude Code, Cursor, Codex…) working on this
repository. `AGENTS.md` and `.cursor/rules/use-bun-instead-of-node-vite-npm-pnpm.mdc`
are symlinks to this file — edit this one only.

Documentation is split by audience:

- **Users of Lyn**: the VitePress site in [`docs/`](docs/guide/introduction.md),
  published to GitHub Pages on every push to `main`. Keep it in sync when
  you change public behaviour.
- **Maintainers**: [`CONTRIBUTING.md`](CONTRIBUTING.md) (workflow, checks,
  doc rules) and this file (architecture, conventions).

Never put repository internals (sandbox, `testing/utilsTest.ts`,
`NODE_ENV=lyn-test`, Docker, `src/` paths) in `docs/`. Follow the doc rules
in CONTRIBUTING.md before editing a page.

**The docs ship with the code.** A change users can see (new option,
export, route behaviour, error code, default, CLI command) updates, in
the same pull request: the matching `docs/` page, `docs/reference/api.md`,
and the README's Features table when it adds a capability. A new page
needs a `description` frontmatter line and a sidebar entry, which put it
in `llms.txt`. The `docs-sync` CI job fails a `feat` or `fix` pull request
that touches neither `docs/` (outside `docs/features/`) nor `README.md`,
unless its body has a `No docs change: <reason>` line. Before declaring
a ticket done, reread the pages it touches against the code.

## What Lyn is

Lyn is an all-in-one backend framework written in TypeScript that runs **only on
Bun**. It provides, on top of `Bun.serve`:

- a chainable route builder (`new Lyn().get(...).post(...).listen()`) with
  its own router,
- `app.handle(request)` to run a `Request` through the app without a server,
- Zod-based validation of `body`, `params` and `query`, with the handler
  context typed from the schemas,
- a uniform JSON error format (`LynError`),
- typed environment-variable loading at startup,
- Postgres through Drizzle, built in (`database: { schema }` → typed `ctx.db`),
- auth through better-auth, built in (`auth: defineAuth({ … })` → `{ auth: true }` guards, typed `ctx.user`),
- pino logging.

It targets POCs, solopreneurs and agencies: users should write as little
configuration as possible, and every public API must be precisely typed.
Batteries included: every tool Lyn uses (drizzle-kit, better-auth…) is a
regular dependency, there are **no peer dependencies**, and users import
them only through Lyn's entries. The package (`@rouret/lyn`) is published on npm; `bun run build` writes
it to `dist/`, `bun run release` publishes a new version.

## Commands

Always use Bun. Never use node, npm, npx, pnpm, yarn, vite, jest or ts-node.

| Task                       | Command                                  |
| -------------------------- | ---------------------------------------- |
| Install deps               | `bun install`                            |
| Run the sandbox app (hot)  | `bun run dev` → `testing/local.ts` on :3000 (needs `NODE_ENV` set) |
| Run all tests              | `bun run test` (sets `NODE_ENV=lyn-test`) |
| Run all tests + Postgres   | `bun run test:db` (starts the `postgres-test` container, sets `TEST_DATABASE_URL`) |
| Run one test file          | `NODE_ENV=lyn-test bun test test/validation.test.ts` |
| Coverage                   | `NODE_ENV=lyn-test bun test --coverage`  |
| Dead-code check            | `bun run deadcode` (knip)                |
| Build to `dist/`           | `bun run build`                          |
| Check the packed package   | `bun run check:package` (pack → publint, attw, consumer project) |
| Check the build in the example | `bun run check:example` (pack:example → example typecheck + tests on its Postgres, then restores its package.json and bun.lock and stops that Postgres) |
| Release (maintainer only)  | `bun run release <patch\|minor\|major\|x.y.z> [--dry-run]` |
| Docs site (hot)            | `bun run docs:dev`                       |
| Docs build (dead links)    | `bun run docs:build`                     |
| Type-check                 | `bunx tsc --noEmit`                      |
| Dev Postgres + pgAdmin     | `docker compose up -d postgres pgadmin`  |

Tests that need Postgres are wrapped in `describe.skipIf(!TEST_DATABASE_URL)`:
`bun run test` skips them, `bun run test:db` runs everything. The
`postgres-test` service uses port 54329 and a tmpfs, so it never touches the
dev database and starts empty. Run `bun run test:db` before committing any
change under `src/features/database.ts` or the request lifecycle.

Prefer `bun run test`: Lyn's internal logs are only silenced when
`NODE_ENV=lyn-test`. Tests must still pass with any `NODE_ENV`, including
when run from an IDE runner.

Requires Bun `>= 1.3.6` (`engines` in `package.json`).

## Layout

```
src/
  index.ts     Lyn class (route builder, handle, listen/stop/url, db, auth), public exports: Lyn, z, logger, ErrorBuilder, LynError, LynEnvError, LynConfigError, LynDatabaseError, LynAuthError
  auth.ts      public `@rouret/lyn/auth` entry, the ONLY module importing better-auth at run time: defineAuth (compiles
               Lyn's config into BetterAuthOptions with the pinned defaults, schema check, email queue, audit plugin),
               sign-in methods and plugins with Lyn defaults (social, magicLink, emailOtp, bearer, twoFactor, organization,
               admin, apiKey, passkey, jwt), re-exports better-auth/plugins, createAuthMiddleware, APIError
  auth-email.ts  built-in auth emails (en, fr), `templates`, the `html` escaping tag, renderAuthEmail, the tracked email queue
  config.ts    public `@rouret/lyn/config` entry: defineConfig + LynCliConfig (lyn.config.ts for the CLI)
  cli/
    index.ts     `lyn` bin (package.json "bin"): parses `lyn db <generate|migrate|studio>`, sets process.exitCode
    exit-code.ts EXIT_CODE (SUCCESS, FAILURE)
    db.ts        generate / studio → drizzle-kit (temp config, URL read from env), migrate → src/migrations.ts
    auth.ts      `lyn auth generate`: imports the project's src/auth.ts, renderAuthSchema(definition.tables()) → src/db/auth-schema.ts;
                 `lyn auth promote <email> [role]`: sets user.role through DATABASE_URL (the first admin)
  project-config.ts  loadDatabasePaths / loadAuthPaths: optional lyn.config.ts (cwd), defaults src/db/schema.ts, drizzle/,
               src/auth.ts, src/db/auth-schema.ts (CLI + migrateOnStart)
  config-error.ts  LynConfigError: invalid options or routes, thrown while building an app or a route
  client-ip.ts createClientIpResolver: server.clientIp ("socket" | x-forwarded-for + hops | single-value header);
               CLIENT_IP_HEADER + withoutClientIpHeader (dispatch drops any incoming x-lyn-client-ip)
  node-env.ts  isStrictNodeEnv: any NODE_ENV other than development / test / lyn-test is strict
  migrations.ts  assertMigrationsExist, applyMigrations (drizzle migrator on a reserved connection holding pg_advisory_lock)
  db.ts        public `@rouret/lyn/db` entry: re-exports drizzle-orm + drizzle-orm/pg-core (5 ambiguous types re-exported from pg-core)
  features/
    feature.ts   FeatureDefinition: config → { env?, create({ app, own, context }) → Feature } | undefined; Feature: { context?, routes?,
                 reservedPrefixes?, authenticate?, authorize?, logPath?, onRequest? (async), onStart?, onStop?, onResponse?, mapError?, onRoute? } — internal, not a public plugin API;
                 Authenticate / Authorize take the route's validation.auth as an opaque `unknown` guard, so nothing here depends on auth
    auth.ts      authFeature (no runtime better-auth import): env (BETTER_AUTH_SECRET/URL/TRUSTED_ORIGINS), strict-env checks,
                 GET+POST basePath/* routes, authenticate (getSession + Origin check), authorize (role / permission guards, undefined for
                 true / "optional"), APIError mapping, logPath, pinned-options check,
                 the auth types (LynAuthDefinition, AuthOf, AuthContext, GuardOf, GuardContext)
    cors.ts      CorsConfig, corsFeature (onResponse: actual + preflight headers)
    openapi.ts   OpenApiConfig, openapiFeature (GET path → OpenAPI 3.1 document of the user routes collected by onRoute, LynError responses, auth security schemes;
                 ui → GET ui: Scalar page from jsDelivr, pinned + SRI, its own CSP with the inline script's sha256)
    rate-limit.ts  RateLimitConfig, rateLimitFeature (onRequest: fixed window per key, in memory, 429 + Retry-After)
    database.ts  DatabaseConfig, databaseFeature (DATABASE_URL env, Bun SQL, snake_case, ping / close, Postgres SQLSTATE → 409/400), DatabaseContext, DatabaseOf
  router.ts    Segment trie: path validation, matching, params extraction; isUnderPrefix (segment-wise prefix test, used for
               reserved prefixes and auth's logPath)
  coerce.ts    coerceValue: plain decimal or boolean according to the zod field (unwraps .optional() / .default() with unwrapField; hex and exponents stay strings)
  query.ts     readQuery: reads schema keys from URLSearchParams (getAll for z.array fields), coerceValue
  params.ts    coerceParams: coerceValue on router params
  body.ts      readJsonBody: size cap (413, default 1 MiB, server.maxBodyBytes), NO_BODY, JSON content type (415), JSON.parse inside try (INVALID_JSON)
  request-log.ts  resolveRequestId (safe incoming X-Request-Id or UUID), logRequest (level by status),
               runWithRequestLog / currentRequestLog (AsyncLocalStorage set by handle(), used by query logs)
  shutdown.ts  one shared SIGINT/SIGTERM listener: stops every running app, then re-raises the signal
  host.ts      Host header allowlist checked while listen() is serving
  request.ts   Route match → 404/405/OPTIONS, or lifecycle: authenticate → middlewares → validation → handler → response / error
  types.ts     All public & internal types (Context, RequestContext, Middleware, Validation, RouteHandler, LynConfig…)
  env.ts       Env-var schema → parsed values, throws LynEnvError on invalid/missing
  error-builder.ts  ErrorBuilder: immutable builder (status / code / message, cause, headers, shortcuts per status);
               generic flags make build() a type error until code, status and message are set; status() throws LynConfigError outside 400–599
  error.ts     LynError + concrete errors (VALIDATION, NO_BODY, INVALID_JSON, UNSUPPORTED_MEDIA_TYPE, UNAUTHORIZED, FORBIDDEN, NOT_FOUND, METHOD_NOT_ALLOWED, CONFLICT, TOO_MANY_REQUESTS, INTERNAL_SERVER_ERROR)
  logger.ts    one pino root `logger` (exported) + `internalLogger` child (msgPrefix "[Lyn] ");
               options from env: JSON in production, pino-pretty otherwise, LOG_LEVEL, silent in lyn-test
  http-status.ts  HTTP_STATUS (named status codes), isClientError, isServerError
  http-method.ts  LYN_SUPPORTED_METHODS, IMPLICIT_METHOD (HEAD, OPTIONS), RouterMethod, UNSAFE_METHODS (CSRF), formatAllowHeader
  utils.ts     getDefaultStatusFromMethod
test/          bun:test suites + constantsTest.ts (TEST_LYN_CONFIG) + fixtures/ (Drizzle schema, SQL, auth.ts + generated auth-schema.ts)
testing/       local.ts (dev sandbox) and utilsTest.ts (createTestClient, built on app.handle)
scripts/build.ts  `bun run build`: Bun.build + tsc (tsconfig.build.json) → dist/
scripts/check-package.ts  `bun run check:package`: consumer smoke test of the packed tarball (CI job `package`)
scripts/pack-example.ts  `bun run pack:example`: packs Lyn into examples/feedback-board/lyn.tgz (gitignored) and reinstalls it there
scripts/check-example.ts  `bun run check:example`: pack:example, example typecheck + tests, then always restores the example's
               package.json and bun.lock (refuses to start if they have uncommitted changes) and stops its postgres-test
scripts/release.ts  `bun run release`: checks → version commit + tag → push → npm publish → GitHub release with the tarball
scripts/release-notes.ts  release notes grouped from the Conventional Commits since the previous `v*` tag
docs/          user documentation (VitePress site, one folder per sidebar category);
               docs/.vitepress/llms.ts writes llms.txt + llms-full.txt into the built site
CONTRIBUTING.md  maintainer workflow and doc-writing rules
```

Imports inside `src/` use the `#lyn/*` → `./src/*.ts` subpath import from
the `package.json` `imports` map (not tsconfig `paths`, which consumers'
`tsc` ignores).
Tests import `test/...` and `testing/...` via `baseUrl: "."`.

## Architecture

### Route registration (`src/index.ts`)

- `get/post/put/patch/delete(path, handler, validation?)` add a `Route` to the
  router and return `this`. They are readonly instance fields typed
  `RouteMethod` (`BodilessRouteMethod` for `get`, which has no body generic),
  all calling the private `register(method, route)`: not prototype methods,
  so a subclass cannot override them. `use(middleware)` is a field too: it
  replaces `this.middlewares` with a new array, and `register` stores the
  current array on the route (`route.middlewares`), so a route runs the
  middlewares declared before it only. Feature routes have none. A user GET route is also added to the
  router under `HEAD`; feature routes are not, so HEAD on them is a 405.
- `handle(request, { ip? })` is the single entry point (`dispatch(request, { ip })`;
  `listen()` calls `dispatch` with a lazy `ip` getter that runs the
  `server.clientIp` resolver, so `server.requestIP` only runs when something
  reads it). `ctx.ip` and the rate limit default key read that `ip`. `dispatch` returns a `Response` directly when
  nothing awaits (sync handler, no `onRequest`, no middleware), a promise otherwise; `handle()`
  always returns a promise. Steps: incoming `x-lyn-client-ip` removed (`withoutClientIpHeader`, a rebuild only when present) → request id + request logger
  (`createRequestLogger`: the pino child is created on the first line; `logRequest`
  returns early when its level is off) →
  pathname sliced from `request.url` (`pathnameOf`: Bun and `new Request` already
  normalize it, so it equals `new URL().pathname` and never throws) → Host check →
  each feature's async `onRequest`, skipped when no feature has one (first LynError
  answers, e.g. 429; a thrown LynError answers too, anything else is
  logged and becomes a 500) → `router.match` → `handleRouteMatch({ …, log, appContext })`
  → each feature's `onResponse` → one `logRequest`
  line. Tests and `listen()` both
  use it. While a server is running, a `Host` header outside
  `server.allowedHosts` (default `127.0.0.1`, `localhost`, `::1`, plus the
  bind address when it is not a wildcard) is `400 INVALID_HOST` before
  routing. Only the name is compared: the port is ignored, since load
  testers and proxies send `Host` without it. `handle()` without
  `listen()` does not check `Host`.
  Only unexpected errors are logged inside the lifecycle (name, stack
  frames, and SQLSTATE — never the message, which can hold the SQL and
  its parameter values); LynErrors are covered by the request line.
- `listen(port = 0)` is async: status `stopped → starting`, runs every
  feature's `onStart` (database ping), then calls `Bun.serve({ hostname, fetch: (req, server) => this.dispatch(req, { ip }), idleTimeout: 30 })`.
  `hostname` defaults to `127.0.0.1` (`server.hostname` overrides it; `"0.0.0.0"` and `"::"` are wildcards).
  Bun's native `routes` option is deliberately **not** used, so that
  `handle()` and the server cannot diverge. The ASCII logo is printed unless
  `config.start.hideLynLogo`. `baseUrl` is `http://127.0.0.1:<port>` for a
  loopback or wildcard bind, otherwise `http://<hostname>:<port>`.
  Port `0` = random free port.
- `url` getter throws if `listen()` has not been called.
- `listen()` rejects while `starting` or `running`; a failed `onStart` (or
  `Bun.serve`, e.g. port in use) runs `onStop` on the features already started (reverse order, failures logged,
  the start error is the rejection) and resets the status to `stopped`. `stop()` stops the server, runs `onStop` in reverse
  feature order (closes the pool) and unregisters the app from
  `src/shutdown.ts`. `listen()` registers it: one shared `SIGINT`/`SIGTERM`
  listener exists while at least one app runs; on a signal it detaches,
  `stop()`s every app (errors logged through `errorForLog`), then re-raises the signal so the
  process exits as usual, unless the user has their own listener for it.
- Any number of `Lyn` instances may coexist (no singleton).
- The constructor creates features in order, each `create` receiving the
  context of the earlier ones (auth needs `db`), then adds their `routes`
  to the router. `addRoute` refuses user paths under a feature's
  `reservedPrefixes` (`isUnderPrefix` from `src/router.ts`, compared by
  segments: `/api/authors` is fine) and an `auth` guard when no feature
  authenticates. The guard hooks (`Authenticate`, `Authorize`) are declared
  in `src/features/feature.ts`; it and `src/request.ts` import nothing from
  auth, and the route's `validation.auth` value is opaque to them.

### Router (`src/router.ts`)

- `createRouter()` → `{ add(route), match(method, pathname) }`.
- Trie of path segments. Each node has `staticChildren`, one `paramChild`,
  one `wildcardChild`, and `routesByMethod`.
- `add` throws on: empty path, missing leading `/`, `*` not last, a params
  schema key that is not a `:param` of the path, same method on the same shape (`/:id` and `/:userId` share the param node → duplicate).
  Param names are stored per route, so different names at one position work.
- `match` walks depth-first with backtracking, priority static > param >
  wildcard. Empty segments are dropped (trailing/double slashes ignored).
  Params are `decodeURIComponent`-ed, raw if decoding fails.
- A route without params or wildcard is also stored by its exact path; `match`
  looks the pathname up there first and only walks the trie on a miss (an
  exact static path always wins the walk anyway).
- `add(route, method = route.method)`: `Lyn.addRoute` registers each user
  GET route a second time under `HEAD` (no `head` builder, so OpenAPI never
  lists it); `allowedMethods` keeps insertion order, so HEAD follows GET.
- Returns `found` (route + params) | `method_not_allowed` (allowedMethods) | `not_found`.

### Request lifecycle (`src/request.ts`)

```
handleRouteMatch(request, pathname, match)
  ├─ not_found          → 404 NOT_FOUND
  ├─ method_not_allowed → OPTIONS ? 204 + Allow : 405 METHOD_NOT_ALLOWED + Allow
  │                        (formatAllowHeader: the node's methods, OPTIONS last)
  └─ found              → handleRequestLifecycle(request, route, params)

handleRequestLifecycle
  └─ set = { status: default for method, headers: getter creating the Headers on first read (setter too) }
  └─ handleRequest
       body   → readJsonBody: size? JSON content type? JSON.parse in try, safeParse  → PAYLOAD_TOO_LARGE / NO_BODY / UNSUPPORTED_MEDIA_TYPE / INVALID_JSON / VALIDATION
       params → coerceParams, then safeParse (or safeParseAsync, below)        → VALIDATION
       query  → readQuery, then safeParse (empty query allowed)                → VALIDATION
                (body is parsed with safeParseAsync; params and query too when the schema or a field has a
                 refinement, decided once per schema, else safeParse keeps the sync path. Never safeParse a
                 schema that may be async: zod drops the refinement's promise, a rejection is unhandled)
       auth   → only when validation.auth is set: feature.authenticate BEFORE body/params/query (401 / 403 CSRF),
                its context (user, session) merged into the handler's;
       middlewares → only when route.middlewares is set (no promise otherwise): runMiddlewares, after authenticate
                and before body/params/query, awaited in order; each sees request/set/signal/ip, the context so far
                and, with auth configured on a route without auth, user/session null (the handler doesn't get those);
                a returned object is merged into the context, a returned Response goes to respond() and skips the rest;
                a throw is a handler throw. Inside the request timeout. feature.authorize then runs AFTER validation
                with { ...appContext, ...validatedInput }: auth returns undefined for true / "optional" (nothing to check),
                and checks { role } / { permission } guards (403, or 404 for non-members), adding organizationId
       return handler(context)   (408 after server.requestTimeoutMs, default 30s, which also aborts ctx.signal;
                                  the timer is armed only when the body is read or the handler returns a promise:
                                  a timer cannot interrupt synchronous code anyway. ctx.signal is a getter that
                                  builds AbortSignal.any([request.signal, timeout]) on first read)
  └─ respond: with validation.response, a non-Response result goes through safeParse; success → its output is sent,
     failure → one error log of the issues' { path, code } only (never input or message), then 500 INTERNAL_SERVER_ERROR
  └─ handleResponse: a Response → rebuilt (its headers may be immutable) with set.headers it lacks, Set-Cookie appended,
     X-Request-Id + nosniff; undefined → empty body, no Content-Type; string → text/plain; charset=utf-8; anything else → Response.json.
     Headers untouched → a plain init object (Content-Type, X-Request-Id, nosniff): no Headers object at all;
     touched → defaults added to the handler's Headers.
     Every Response is created with `X-Request-Id`, `X-Content-Type-Options: nosniff` and the security headers
     (Referrer-Policy, X-Frame-Options, Content-Security-Policy, plus Strict-Transport-Security when
     isStrictNodeEnv), each unless the handler set its own: handleResponse, handleError(error, requestId,
     securityHeaders), the OPTIONS 204, invalidHostResponse. `securityHeadersFor(nodeEnv)` picks one of two
     module constants once, in the Lyn constructor; it travels next to requestId.
     dispatch never reads response.headers: Bun builds that Headers object lazily (~45 ns).
  └─ catch: isLynError → handleError(error) ; mapError → LynError or Response (auth redirects) ; else log + InternalServerError (500, no details leaked)

handleError → Response.json({ code, message, cause }, { status, headers: error.headers })
```

Default statuses: GET 200, POST 201, PUT 200, PATCH 200, DELETE 204.
`finishResponse` passes every answer through `withoutForbiddenBody` after
the features' `onResponse`: a HEAD answer loses its body (status and
headers kept), a 204 its body and `Content-Type`, and the original body is
cancelled. `Bun.serve` drops those bodies itself, `handle()` does not. Handlers override
via `set.status`; `set.headers` is kept. `Content-Type` is only defaulted
when the handler did not set it.

### Features (`src/features/`)

Built-in features are internal modules listed in `BUILT_IN_FEATURES`
(`src/index.ts`), an ordered object whose keys name the owner in the
"is reserved: … belongs to <key>" error. Each exports a `FeatureDefinition`: `(config) → undefined`
when disabled, else `{ env?, create }`. The constructor collects every
feature's `env` and parses it with the user's in one `parseEnvs` pass (one
`LynEnvError`, kept off `app.env`), then calls `create({ app, own })` with
the typed `app.env` and the feature's own variables. `Lyn` merges
their `context` into every handler context, runs `onStart` in order on
`listen()`, `onStop` in reverse order on `stop()`, and pipes every response
through `onResponse`. When a handler throws something that is not a
LynError, the first feature whose `mapError` returns a LynError answers
(logged at warn with the original error); otherwise 500. Adding a feature = a new file + one entry in
`BUILT_IN_FEATURES`; never add `if (this.config.x)` branches to `Lyn`
methods.
Users only see `new Lyn({ … })` options.

### Database (`src/features/database.ts`)

- `new Lyn({ database: { schema, url? } })`. Without `url`, `DATABASE_URL` is
  parsed by `parseEnvs` in the same pass as the user env (one `LynEnvError`
  for all problems) but kept off `app.env`. `url` may be a function of the
  typed `app.env`; a blank result throws `LynDatabaseError`.
- `createDatabase` = `drizzle({ client: new SQL(url), schema, casing: "snake_case" })`.
  Bun SQL connects lazily, so creation is sync and `app.db` exists right
  after the constructor; `handle()` works without `listen()`.
- Feature: `context: { db }`, `onStart` = `select 1` →
  `LynDatabaseError("Cannot connect to the database: <cause>")` (cause from
  `DrizzleQueryError.cause`, never the URL or the query); `onStop` closes the
  pool and marks it closed, so a later `listen()` explains it can't reconnect.
- `mapError`: finds `SQL.PostgresError` (thrown directly or as Drizzle's
  `cause`) and maps its `errno` (SQLSTATE): 23505 / 23503 → `ConflictError`,
  23502 / 22P02 → `InvalidValueError` (code `VALIDATION`). Fixed messages
  only: never the table, constraint, SQL or values.
- `db` is the raw `drizzle()` return type (`BunSQLDatabase<TSchema> & { $client: SQL }`).
  Never wrap it. Drizzle errors' `message` contains the SQL and parameters:
  never forward it to clients.
- Drizzle is imported statically (~10 ms, measured): no lazy loading.
- `statementTimeoutMs` (default `server.requestTimeoutMs`, `0` = off) →
  `connection: { statement_timeout }` on the pool, so no query outlives
  its request. `applyMigrations` sets it to 0 on its reserved connection
  and resets it before releasing.
- `pool` → `new SQL(url, { ...DEFAULT_POOL, ...pool })`; Lyn's defaults
  (max 10, idleTimeout 30 s, connectionTimeout 10 s) are explicit so the
  docs don't depend on Bun's.
- `logQueries` → Drizzle `logger` writing `{ query, paramCount }` at info
  on `currentRequestLog()` (request id) or `internalLogger` outside a
  request. Never log parameter values.
- `migrateOnStart` → `onStart`, after the ping: `loadDatabasePaths(process.cwd())`
  then `applyMigrations` (advisory lock, so concurrent instances migrate
  once); failures → `LynDatabaseError("migrateOnStart failed: …")`.
- Bun SQL JSON-encodes strings bound to json/jsonb params, so Drizzle's
  `JSON.stringify` double-encoded them. `createDatabase` sets
  `mapToDriverValue` on each json/jsonb column of the schema so the value
  is passed through. The shared `PgJson`/`PgJsonb` prototype is left
  alone, so other Drizzle clients in the process keep `JSON.stringify`.
  `test/database-driver.test.ts` (load + JSON) guards the round trip:
  re-run it on every Bun or Drizzle upgrade, and drop the patch once
  upstream is fixed.

### Auth (`src/auth.ts`, `src/features/auth.ts`)

- `defineAuth(config)` (pure: the CLI imports it) returns a
  `LynAuthDefinition`: `{ basePath, cookieDomain, tables(), create(input) }`
  plus a phantom `__instance` type (`ReturnType<typeof betterAuth<CompiledOptions>>`).
  `AuthOf`, `AuthContext` and `GuardContext` read `__instance["$Infer"]["Session"]`.
  Plugin fields reach `$Infer` because `defineAuth` has a `const` type
  parameter and `CompiledOptions` keeps the plugins tuple and the
  `additionalFields` types; never intersect it with `BetterAuthOptions`
  (that widens every field).
- `authFeature` (order: database, auth, cors, rate limit, openapi) parses
  `BETTER_AUTH_SECRET` (`minLength: 32`, placeholders refused),
  `BETTER_AUTH_URL` (`type: "url"`) and `BETTER_AUTH_TRUSTED_ORIGINS`
  (optional) with the user env. `NODE_ENV` other than development / test /
  lyn-test is strict: https URL, `server.clientIp`, `email.send` required,
  no wildcard origins. `cors` must have `credentials` and no `"*"`.
- `create` builds better-auth with everything security-related set
  explicitly (better-auth's own `NODE_ENV` / `TEST` logic is never
  inherited): origin and CSRF checks on, rate limit on with per-endpoint
  rules (better-auth's memory store, which prunes itself), `secret` and
  `baseURL` passed, `useSecureCookies`, `ipAddressHeaders:
  ["x-lyn-client-ip"]`, argon2id via `Bun.password`, uuid ids, telemetry
  off, logger → `internalLogger`. Emails go through a tracked queue drained
  by `onStop` (10 s). `onStart` re-checks the merged options
  (`$context`), since a plugin's `init` can change them.
- Schema check at construction: `getAuthTables(options)` against
  `database.schema` by **export name and property name**, which is how
  the Drizzle adapter addresses tables and columns.
- `dispatch` removes any incoming `x-lyn-client-ip`; the auth routes set the
  resolved IP. better-auth's log messages go through `EMAIL_PATTERN` redaction. They also strip the API key headers
  (`definition.apiKeyHeaders`): better-auth's api-key hook would otherwise
  turn a key into a session on every auth endpoint (create keys, change the
  account). `authenticate` calls `getSession({ returnHeaders: true })`,
  forwards its `Set-Cookie` (also on 401), and refuses cookie-authenticated
  `UNSAFE_METHODS` (every supported method but GET, from `src/http-method.ts`) from an untrusted origin (403 `CSRF`, or no session with
  `"optional"`). Requests on the auth prefix are logged as `basePath/*`.
- `defineAuth` also declares `env` (OAuth credentials, `<PROVIDER>_CLIENT_ID`
  / `_CLIENT_SECRET` unless given), parsed with the rest; `BETTER_AUTH_SECRETS`
  is parsed and passed as `secrets`, since better-auth would read it anyway.
  Microsoft's `mapProfileToUser` is wrapped so `emailVerified` follows
  `xms_edov` only. Plugin types reach `$Infer` through `Enabled<…>`
  tuples; generic plugins need an instantiation (`admin<{}>`,
  `DefaultOrganizationPlugin<{}>`), or their fields are lost.
- Guards: the definition carries a phantom `__guardKinds: { kinds: "role" |
  "permission" }` (wrapped: inferring from an optional `never` yields the
  constraint). `GuardOf<TAuth, ValidatedInput<…>>` is the `TGuard`
  constraint, so `organization: { param }` keys are checked against the
  route's schemas. The source can't be a function: the handler is typed
  before `validation`, so a context-sensitive callback would never be
  inferred.
- With an API key, `getSession({ returnHeaders: true })` returns
  `headers: undefined`.
- `APIError`s thrown in handlers are detected by duck typing (`name`,
  string `status`, `statusCode`) → `LynError`, or a 302 `Response` for
  `status === "FOUND"`.
- `test/auth.test.ts` (Postgres) covers the flows and the better-auth
  behaviours Lyn relies on; run it on every better-auth upgrade (`~1.7.7`).

### OpenAPI (`src/features/openapi.ts`)

Disabled unless `config.openapi` is set. Serves `GET <path>` (default
`/openapi.json`, reserved like the auth prefix). User routes are added
after the constructor, so `Lyn.addRoute` passes each one to every
feature's `onRoute`; feature routes never go through it, so the document
lists only user routes. The document is built on each request: paths
`:id` → `{id}` and a trailing `*` → `{wildcard}`, path params (required, `{ type: "string" }` without a
params schema), query params (required unless `.optional()` or `.default()`,
detected with `unwrapField` from `coerce.ts`), `requestBody` from
`z.toJSONSchema(body)`, the method's default status in `responses` (with `content` from
`validation.response`, `io: "output"`), plus
`LynError` errors (`components.schemas.LynError`): 400 when a
body/params/query schema exists, 401 + 403 for `auth` guards other than
`"optional"`, 404 for `{ permission, organization }`. `toJSONSchema` runs with `unrepresentable: "any"`, so a
transform never turns the spec into a 500, and `io: "input"`, so a
`.default()` field is not required.
With auth, the feature reads `context.auth` (auth comes earlier in
`BUILT_IN_FEATURES`) and builds `securitySchemes` on the first
successful request (a failure is not cached), from `$context` (no SQL): `sessionCookie` (real
`authCookies.sessionToken.name`), `bearerAuth` and `apiKey` when the
`bearer` / `api-key` plugin ids are in `options.plugins`. API key header
names come from `definition.apiKeyHeaders` (the plugin hides its
options): `apiKey.apiKeyHeaders`, default `x-api-key`. `AuthConfig.apiKey`
only exposes `schema` and `apiKeyHeaders`, so hashing and
`enableSessionForAPIKeys: true` stay pinned. Guarded routes list every
scheme in `security` (OR), `"optional"` adds `{}`. Only type imports
from `features/auth`: no better-auth at run time.
`openapi.ui` adds a reserved `GET <ui>` route (refused when equal to
`path`) answering an HTML page built once in `create`: Scalar from
jsDelivr at a pinned version with SRI, and a CSP whose `script-src` holds
only that URL and the sha256 of the single inline script.

### Rate limit (`src/features/rate-limit.ts`)

Disabled unless `config.rateLimit` is set (`max`, `windowMs` default 60 s,
validated as positive integers). `onRequest` ignores CORS preflights
(`isPreflightRequest` from `cors.ts`), then lets a request through when
`skip(request, { ip })` is true, then keys it with `key(request, { ip })`,
default the connection IP (IPv6 grouped by /64, IPv4-mapped read as IPv4), so `handle()` without `listen()` is never
limited by default; `undefined` skips the limit. `key` and `skip` may be
async. Fixed window per key, stored in two generations of `Map`s
(`current`, `previous`) that rotate every window: a rotation drops a whole
`Map` instead of sweeping it, and a `current` holding
`MAX_CLIENTS_PER_GENERATION` (100 000) keys rotates early, so memory stays
bounded under key rotation. Clock: `performance.now()`.
Over `max` → `TooManyRequestsError` (429, `Retry-After` in seconds), before
routing, so 404s count too; CORS still applies to the 429. In memory and
per process: no shared store.

### CORS (`src/features/cors.ts`)

Disabled unless `config.cors` is set (checked by `assertValidCorsConfig` in
`resolveCorsConfig`: `"*"` + `credentials` throws, so does `credentials`
without `allowedHeaders`). `Lyn.handle` passes every
response, errors and 404/405 included, through `applyCors`: `Vary: Origin`
unless origin is `"*"`; if the request `Origin` is allowed, sets
Allow-Origin (+ Allow-Credentials); on a preflight (OPTIONS + Request-Method
+ 204) sets Allow-Methods from the `Allow` header, Allow-Headers (config or
echo of Request-Headers) and Max-Age (default 600); otherwise Expose-Headers.
Refused origins get no CORS header but the request is still processed.
`cors` may be a function of the typed `app.env` (`CorsOption`): the cors
feature and auth's cors checks both call `resolveCorsConfig` in `create`,
after the env is parsed; it caches the result in a `WeakMap` keyed by the
app's env object, so the function runs and is validated once per app.

### Typing

`Context<TBody, TParams, TQuery, TAppContext, TPath>` = `BodyContext & ParamsContext & QueryContext & TAppContext & { request, set, signal, ip }`.
Generics default to `undefined`, so `ctx.body` only exists when a body schema
is passed. Route methods take the path as a `const TPath`: without a params
schema, `ctx.params` is `PathParams<TPath>` (each `:name` → `string`, `{}`
without any; `*` is not a param), and `Validation.params` is intersected with
a `NoInfer` check that rejects schema keys missing from the path. A
non-literal `string` path gives `Record<string, string>` and no check.
`TResponseSchema` is inferred from `validation.response` (the handler is context-sensitive, so
`z.input` in its return type is not an inference site): `HandlerResponse` is
`z.input<T> | Response`, maybe in a promise, else `RouteHandlerBodyResponse`.

`use()` returns `Lyn<…, TMiddlewareContext & Added>`: the fourth generic
(`{}` by default) is intersected with each route's `AppContext`, so only
routes chained after `use()` see the fields (`this` is the new type). A
middleware's ctx is `MiddlewareAppContext` (`db`, `auth`, and with auth
`GuardContext<TAuth, "optional">`) & `TMiddlewareContext` & `RequestContext`;
`void`, `undefined` or a `Response` add nothing.

`Lyn<TEnvConfig, TSchema>`: `TSchema` is inferred from
`database.schema` (default `undefined`); route methods pass
`DatabaseContext<TSchema>` as `TAppContext`, so `ctx.db` exists only with a
database, and `app.db` is `DatabaseOf<TSchema>` — a branded type whose only
key is the "No database configured…" message otherwise. Conditionals use
`[TSchema] extends [DatabaseSchema]` to avoid distribution. A third
generic, `TAuth`, is inferred from `auth`; route methods take a `const
TGuard extends GuardOf<TAuth>` from `validation.auth`, and `auth` without
`database` is a type error (`AuthNeedsDatabase`). Every typing
change ships with `@ts-expect-error` / `satisfies` cases in
`test/types.test.ts`. Allowed schema shapes:

- body: any `ZodType`
- params: `z.object` of `ZodString | ZodStringFormat | ZodNumber | ZodEnum`
  (`ZodStringFormat` covers `z.uuid()`, `z.email()`, `z.iso.datetime()`…)
- query: `z.object` of those plus `ZodBoolean`, or a `ZodArray` of one of
  them, each optionally `.optional()` or `.default()`

### Build (`scripts/build.ts`)

- `Bun.build` (target bun, `splitting: true`) bundles the five entries
  (`index`, `db`, `auth`, `config`, `cli/index`) to `dist/`. Shared chunks
  give every entry one logger and one request-log `AsyncLocalStorage`.
  Every `dependencies` package (and its subpaths) stays external: Lyn and
  the user must share one `drizzle-orm` instance for the JSON patch, and
  pino loads `pino-pretty` by name. `src/index.ts` imports only `version` from
  `package.json`, so the rest isn't inlined.
- `tsc -p tsconfig.build.json` emits the `.d.ts`, then the script rewrites
  their `#lyn/*` specifiers to relative `./x.js` paths: the `imports` map
  points at `src/`, which isn't shipped.
- `package.json` `exports` (`.`, `./db`, `./config`, `types` first) and
  `bin` point at `dist/`; `files: ["dist"]`; `prepack` runs the build, so
  `bun pm pack` never ships a stale `dist/`. knip can't follow those to
  `src/`, hence the explicit `entry` list in `knip.json`. Never add
  `sideEffects: false`: `src/logger.ts` and `src/features/database.ts` run
  code at import time.
- `scripts/check-package.ts` packs the tarball, runs publint and attw
  (`esm-only` profile) on it, installs it in a temp consumer project and
  checks: `lyn auth generate`, that `dist/index.js` and its chunks import
  nothing from better-auth, one copy each of better-auth,
  `@better-auth/core` and drizzle-orm, one logger and one request-log
  storage across entries, consumer `tsc` (a `@ts-expect-error` fails if
  Lyn's types fall back to `any`, auth guards included), requests
  through `app.handle()` with pretty logs (auth included, with a plugin
  imported from `@rouret/lyn/auth`), the JSON patch on the
  consumer's drizzle-orm (one instance), `lyn --help` and `lyn db generate`
  with a `lyn.config.ts`, the consumer having no drizzle-kit of its own. Run it after any change to
  the build, `package.json` or an entry point.
- Releases are local, run by the maintainer with `bun run release <patch|minor|major|x.y.z>`
  (`--dry-run` stops after `bun publish --dry-run` and undoes the version
  commit and tag). It requires a clean,
  synced `main`, `bun pm whoami` and `gh auth status`; runs `test:db`,
  `tsc`, `deadcode`, `check:package` and `check:example` (which restores
  the example's lockfile itself, even when it fails); then `bun pm version` (commit
  `chore: release x.y.z` + tag `vx.y.z`), refuses a version already on
  npm, packs once, writes the notes (`scripts/release-notes.ts`), pushes
  commit and tag atomically, publishes that tarball and attaches the same
  file to the GitHub release. A prerelease version goes to the `next`
  dist-tag and a GitHub pre-release. Any failure before the push undoes the
  version commit and tag; after it, the script prints the commands left to
  run. Never run it, publish, or add a release workflow without being asked.

### CLI (`src/cli/`)

- `lyn db generate | studio` spawn drizzle-kit's `bin.cjs` with
  `bun --bun`, resolved from Lyn's own location
  (`import.meta.resolve("drizzle-kit")`): an isolated install doesn't
  hoist Lyn's dependencies to the project. Lyn writes a temporary
  `drizzle.config.ts` (dialect, schema/out paths relative to the project,
  `casing: "snake_case"`, `process.env.DATABASE_URL`) and deletes it after;
  the URL is never written to disk. Extra args are passed through.
  drizzle-kit runs in the project root and reads existing snapshots from
  `./${out}/meta`, so an absolute `out` breaks every generate after the
  first one. It also exits with 0 when it crashes.
- `lyn db migrate` uses `drizzle-orm/bun-sql/migrator` directly.
- `lyn auth generate` writes `pgTable`s from `getAuthTables` (through
  `definition.tables()`, so the CLI imports no better-auth itself).
  better-auth applies `defaultValue` / `onUpdate` functions itself; one
  returning a `Date` also becomes `.defaultNow()` /
  `.$onUpdate(() => new Date())`, others write no database default. `test/auth-config.test.ts` checks a generated file passes the
  construction-time schema check.
- `DATABASE_URL` is read through `parseEnvs` (same `LynEnvError` format);
  Bun loads `.env` from the cwd.
- Tests (`test/cli.test.ts`) run the CLI as a subprocess in temp projects
  whose `node_modules` is a symlink to the repo's.
- `lyn db studio` uses the `pg` driver (drizzle-kit picks it): keep `pg`
  until Studio can use another driver.

### Env (`src/env.ts`)

`new Lyn({ env: { key: { name: "ENV_NAME", type: "string" | "number" | "boolean" | "url", minLength?, optional?, default? } } })`
is merged with the built-in `{ nodeEnv: { name: "NODE_ENV", type: "string" } }`.
All variables are parsed from `Bun.env`; blank values count as missing and take
the `default` when there is one (typed by `type`, not checked at run time;
it removes `undefined` from the value's type); any
failure throws one `LynEnvError` listing `NAME: missing` / `NAME: expected …`
(never the value — it may be a secret). The library never calls `process.exit`.
`Lyn<TEnvConfig>` is generic over the config, so the result on `app.env` is
typed: `LynEnv<TEnvConfig>` maps `type` to `string | number | boolean` and
includes the built-in `nodeEnv` key.

## Known gaps and pitfalls

Treat these as current behaviour. Fix them only when asked, and update
`docs/` and this file when you do.

- Users declare errors with `ErrorBuilder` (its `build()` returns a
  `LynError`, also exported), but thrown errors are still recognised by
  duck typing: any object with `isLynError: true`, a string `code` and an
  integer `status` in 400–599 is treated as one; anything else becomes a 500.
- `ValidationError` does `JSON.parse(zodError.message)` and drops each
  issue's `pattern`; relies on Zod 4's message format. A message that is
  not JSON becomes an empty `cause`.
- `DELETE` defaults to 204, so a returned body is dropped.
- An app with a database can't `listen()` again after `stop()` (the pool is
  closed); tests and scripts create a new app instead.
- Only routes declaring `auth` get the Origin (CSRF) check; a handler
  calling `auth.api.getSession()` itself has none.
- better-auth's rate-limit store is a module-level `Map`: every app in the
  process shares it, so tests give each simulated client its own IP.

## Conventions

- TypeScript strict mode with `noUncheckedIndexedAccess`; keep zero `any`
  leaking into public types.
- ESM only, `verbatimModuleSyntax`: use `import type` for type-only imports.
- Chainable API: every route method returns `this`.
- New errors: subclass `LynError` in `src/error.ts` with an UPPER_SNAKE `code`
  and an HTTP status; never put internal details in 5xx responses.
- An invalid option or route declaration throws `LynConfigError`
  (`src/config-error.ts`), never a plain `Error`; runtime-state errors
  (listen twice, `url` before `listen()`) stay plain `Error`s.
- New HTTP method: add it to `LYN_SUPPORTED_METHODS` in `src/http-method.ts`
  (it is then CSRF-checked unless listed in `SAFE_METHODS`), a
  default status in `src/utils.ts`, a builder in `src/index.ts` (a field
  typed `RouteMethod`, or `BodilessRouteMethod` without a body, calling
  `register`), and extend `test/handle.test.ts` + `test/utils.test.ts`.
- No magic numbers or codes in `src/`: name them. A constant shared by
  several modules lives in a module named after its domain
  (`src/http-status.ts` → `HTTP_STATUS`, `src/cli/exit-code.ts`), never a
  catch-all `constants.ts`; a constant used by one module is an UPPER_SNAKE
  `const` at the top of that module (`POSTGRES_ERROR_CODE`,
  `SERVER_IDLE_TIMEOUT_SECONDS`). Group related values in an `as const`
  object. Units go in the name (`_SECONDS`, `_MS`). Tests keep literal
  values: there the number is the specification.
- Use Bun APIs over Node equivalents (`Bun.env`, `Bun.serve`, `Bun.file`, `bun:test`).
- `knip` must stay clean: no unused exports/files in `src/`.

## Comments

Good developers rarely write comments because they write explicit code.
Before writing a comment, try to make it unnecessary: rename, extract a
well-named function, restructure. Comments do not make up for bad code.

### ✅ Good reasons to comment

- **The why.** Explain a choice the code cannot express, and invite a refactor
  if someone finds better:
  ```ts
  // We had to write this because the browser treats everything as a box.
  // If you find a better way, don't hesitate to refactor it.
  ```
  ```ts
  compareTo(o) {
    if (o instanceof WikiPage) { ... }
    return 1; // we are greater because we are the right type
  }
  ```
- **Intent and importance.** Amplify something a reader could underestimate:
  `// this is really important because ...`
- **What humans don't read easily.** Regexes, non-obvious return contracts:
  `a.compareTo(b) // 0 means a === b`
- **Different backgrounds.** Readers may not share your context or opinions;
  a short note can bridge that.
- **Chapters.** Short headings that structure a long file:
  `// shaders`, `// textures`.
- **A guide while writing.** Scaffold the logic step by step, then **remove
  these comments as you code**. This includes TODOs, deleted once done.
  ```ts
  // get the request from the server
  // return the error if it failed
  // format the data
  ```
- **Known debt, OK to refactor.**
  `// not my best work, but we had to ship it by the deadline`
- **Teaching.** When the code is meant to train people or is read by
  external contributors.
- **External sources.** Link the Stack Overflow post / issue / spec the
  solution comes from, so a better answer can replace it later.
- **Warning of consequences.**
  `// Don't run unless you have some time to kill`,
  `// Not thread safe: create each instance independently`

### ❌ Bad comments

- **Saying what the code already says.**
  ```ts
  // if foo equals bar then
  if (foo === bar) {}
  // Default constructor
  constructor() {}
  ```
  No JSDoc on every method: only when needed to understand what it does.
- **Unmaintained comments** that no longer match the code after it changed.
- **Commented-out code.** Delete it; Git keeps the history.
  ```ts
  method1();
  // method2();
  method3();
  ```
- **Compensating for a bad name.** Names must say what a variable holds or a
  function does.
- **Explaining bad code** instead of improving it.
- **Misleading comments.** Misinformation is worse than no comment; keep
  comments clear, concise and true.
- **Journal comments.** No change logs in the code; that's what commit
  messages are for.

When you touch a file, apply these rules to the comments you meet: delete
the bad ones, and check that the good ones are still true.

## Testing

- Framework: `bun:test`. Files are `test/*.test.ts`.
- **Never start a server to test behaviour.** Build an app with
  `TEST_LYN_CONFIG` (hides the logo) and call it through
  `createTestClient(app)` from `testing/utilsTest.ts`, or `app.handle(new Request(...))`
  directly. No `listen()`, no `stop()`, no port.
- Only `test/handle.test.ts > listen` uses a real server, to check that
  `listen()` wires `handle()` correctly. Keep it that way.
- Router logic is unit-tested on `createRouter()` in `test/router.test.ts`.
- Tests share one process: restore any `Bun.env` value you change, and use
  `delete Bun.env.X` rather than assigning `undefined`.
- Every behaviour change ships with a test. Run `bun run test` and
  `bun run deadcode` before declaring work done.
- The test levels (unit, types, usage, HTTP conformance, packed package,
  example) are listed in CONTRIBUTING.md, "Writing tests".
- Every new or changed public API adds its scenario to `test/usage/`. A
  known gap, including a `TODO(lyn)` in the example, has a `test.failing`
  case named after a short name of the gap (`some-gap: …`, the
  same name as in `TODO(lyn) some-gap:`); the fix turns it into
  `test`. Never put a tracker ticket ID (`LYN-n`) in a test name, a test or
  a comment: tickets are the maintainer's own organisation, readers can't
  follow them.
- `test/usage/` imports `@rouret/lyn`, `@rouret/lyn/db` and `@rouret/lyn/auth`
  through the tsconfig `paths` alias to `src/` (no build needed);
  `dist/` stays covered by `check:package`.

## Git and commits

- Tickets go through the factory (section Factory below): one `ticket/<ID>`
  branch and one pull request per ticket, squash-merged by the maintainer, so
  `main` stays linear.
- **No AI attribution in commits**: no `Co-Authored-By: Claude …` (or any
  other agent) trailer, no "Generated with" line. The maintainer is the sole
  author. This overrides any default attribution of your tooling.
- Commit messages are in **English** and follow
  [Conventional Commits 1.0](https://www.conventionalcommits.org/en/v1.0.0/):

  ```
  <type>(<optional scope>): <imperative summary, lowercase, no period, ≤ 72 chars>

  <body: what changed and why, wrapped at 72 columns>

  <footers: BREAKING CHANGE: ..., Refs: #123>
  ```

  | Type       | Use for                                      |
  | ---------- | -------------------------------------------- |
  | `feat`     | a new user-facing capability                 |
  | `fix`      | a bug fix                                    |
  | `docs`     | documentation only (`docs/`, README, CLAUDE.md) |
  | `test`     | adding or fixing tests only                  |
  | `refactor` | code change with no behaviour change         |
  | `perf`     | performance improvement                      |
  | `chore`    | tooling, dependencies, config                |
  | `ci`       | CI configuration                             |

  Useful scopes: `router`, `request`, `validation`, `env`, `logger`, `error`,
  `auth`, `types`.
- Any change to the public API or behaviour that can break users gets `!`
  after the type and a `BREAKING CHANGE:` footer, even before 1.0.
- One logical change per commit. Docs describing a change go with it or in a
  dedicated `docs` commit.
- Before committing: `bun run test`, `bunx tsc --noEmit` and `bun run deadcode`
  must pass (or the remaining knip findings must be pre-existing and stated).

## Roadmap (from README)

Done: routes, lifecycle, body/params/query validation, logger, env vars,
CORS, Postgres with Drizzle, documentation, CLI and migrations, example
project, publish to npm, auth (email + password, social, magic link,
email codes, two-factor, passkeys, bearer, roles, organizations, API keys,
JWT), security checklist, OpenAPI document.
Todo: Redis rate-limit storage for auth.

## Factory

- factory-version: 3.0.0
- Human: Lucas
- Forge: github
- Tracker: hall, project LYN. Statuses: ready = `todo`, in progress = `doing`, in review = `review`, returned = `changes_requested`, to merge = `ready_to_merge`, blocked = `blocked`, done = `done`. Labels: none.
- Main branch: `main`. Feature map: `docs/features/` (one card per framework feature, created by the first ticket that touches it).
- Worktree: `<parent folder>/.worktrees/<repo>-<ID>`.
- Language: everything that enters the repository (commits, docs, PR titles and bodies) is in English; the seal commit is `docs(features): seal <ID>`.
- Sealing: never commit directly on `main`. The seal of a merged ticket ships in the next ticket's pull request.

### Worktree startup

1. `bun install`.
2. `docker compose up -d --wait postgres-test`: test database on port 54329, in tmpfs, shared between worktrees. Only one ticket runs `test:db` at a time.

### Checks

- Lint, types and unit tests: `bunx tsc --noEmit && bun run deadcode && bun run test`.
- E2E: `bun run test:db`, tests in `test`, titles `[<card ID>/AC-n]`. An E2E builds the app with `TEST_LYN_CONFIG` and goes through `createTestClient(app)` or `app.handle(new Request(...))`, never through a server (section "Testing").
- Required formats: none, Lyn has no screen.
- What proves a ticket here: the behaviour observed by a request on a real Lyn app, test Postgres database included, plus types and knip green.
- Test folder for `factory.py freeze`, `manifest` and `lint`: `test`.
