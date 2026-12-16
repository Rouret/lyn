import { ErrorBuilder, Lyn, LynError } from "#lyn/index";
import { expect, it } from "bun:test";
import { TEST_LYN_CONFIG } from "test/constantsTest";
import z from "zod";
import * as databaseSchema from "test/fixtures/schema";
import * as authSchema from "test/fixtures/auth-schema";
import { defineAuth, twoFactor } from "#lyn/auth";
import * as fullAuthSchema from "test/fixtures/auth-full-schema";
import { fullAuthConfig } from "test/fixtures/auth-full";

const withAuthEnv = <T>(build: () => T): T => {
  Bun.env.BETTER_AUTH_SECRET = "k3dP9vQ2xL7mN4wR8tY1zB6cF5hJ0sAa";
  Bun.env.BETTER_AUTH_URL = "http://localhost:3000";
  try {
    return build();
  } finally {
    delete Bun.env.BETTER_AUTH_SECRET;
    delete Bun.env.BETTER_AUTH_URL;
  }
};

it("only exposes the context fields that have a schema", () => {
  new Lyn(TEST_LYN_CONFIG)
    .get("/no-schema", (context) => {
      // @ts-expect-error query is absent without a query schema
      context.query;
      // @ts-expect-error /no-schema has no path params
      context.params.id;
      // @ts-expect-error body is absent on GET
      context.body;
      context.signal satisfies AbortSignal;
      return "ok";
    })
    .post(
      "/users/:id",
      ({ body, params, query }) => {
        const name: string = body.name;
        const id: number = params.id;
        const page: number | undefined = query.page;
        return { name, id, page };
      },
      {
        body: z.object({ name: z.string() }),
        params: z.object({ id: z.number() }),
        query: z.object({ page: z.number().optional() }),
      }
    );

  expect(true).toBe(true);
});

it("types app.env from the env config", () => {
  const previousValues = { PORT: Bun.env.PORT, DEBUG: Bun.env.DEBUG };
  Bun.env.PORT = "3000";
  Bun.env.DEBUG = "1";

  try {
    const app = new Lyn({
      ...TEST_LYN_CONFIG,
      env: {
        port: { name: "PORT", type: "number" },
        debug: { name: "DEBUG", type: "boolean" },
      },
    });

    const port: number = app.env.port;
    const debug: boolean = app.env.debug;
    const nodeEnv: string = app.env.nodeEnv;
    // @ts-expect-error undeclared variables are not on app.env
    app.env.databaseUrl;
    // @ts-expect-error a number variable is not a string
    app.env.port satisfies string;

    expect({ port, debug, nodeEnv: typeof nodeEnv }).toEqual({
      port: 3000,
      debug: true,
      nodeEnv: "string",
    });
  } finally {
    for (const [name, value] of Object.entries(previousValues)) {
      if (value === undefined) delete Bun.env[name];
      else Bun.env[name] = value;
    }
  }
});

it("types ctx.db and app.db from the database schema", () => {
  Bun.env.LYN_TEST_TYPES_PG_URL = "postgres://lyn:lyn@127.0.0.1:1/lyn";
  try {
    const app = new Lyn({
      ...TEST_LYN_CONFIG,
      env: { postgresUrl: { name: "LYN_TEST_TYPES_PG_URL", type: "string" } },
      database: {
        schema: databaseSchema,
        url: (env) => {
          env.postgresUrl satisfies string;
          // @ts-expect-error undeclared variables are not passed to url
          env.databaseUrl;
          return "postgres://lyn:lyn@127.0.0.1:1/lyn";
        },
      },
    }).get("/users", async ({ db }) => {
      const users = await db.query.users.findMany();
      users[0]?.email satisfies string | undefined;
      users[0]?.displayName satisfies string | null | undefined;
      // @ts-expect-error unknown columns are type errors
      users[0]?.password;
      // @ts-expect-error unknown tables are type errors
      db.query.posts;
      return users;
    });

    app.db.select().from(databaseSchema.users) satisfies Promise<unknown[]>;
    expect(app).toBeDefined();
  } finally {
    delete Bun.env.LYN_TEST_TYPES_PG_URL;
  }
});

it("leaves db out of apps without a database", () => {
  const app = new Lyn(TEST_LYN_CONFIG).get("/", (context) => {
    // @ts-expect-error db is absent without a database
    context.db;
    return "ok";
  });

  expect(() => {
    // @ts-expect-error app.db is unusable without a database
    app.db.select();
  }).toThrow();
});

it("types ctx.ip", () => {
  new Lyn(TEST_LYN_CONFIG).get("/", ({ ip }) => {
    ip satisfies string | undefined;
    return "ok";
  });
  expect(true).toBe(true);
});

it("types the session from the auth config and the guard", () => {
  const authConfig = defineAuth({
    emailAndPassword: true,
    plugins: [twoFactor()],
    user: { additionalFields: { plan: { type: "string", defaultValue: "free", input: false } } },
  });
  const buildApp = () => {
    const app = withAuthEnv(
      () =>
        new Lyn({
          ...TEST_LYN_CONFIG,
          database: { schema: authSchema, url: "postgres://lyn:lyn@127.0.0.1:1/lyn" },
          auth: authConfig,
        })
    )
      .get(
        "/me",
        ({ user, session, auth }) => {
          user.email satisfies string;
          user.plan satisfies string;
          user.twoFactorEnabled satisfies boolean | null | undefined;
          session.expiresAt satisfies Date;
          // @ts-expect-error unknown user fields are type errors
          user.missing;
          auth.api.getSession satisfies Function;
          return user;
        },
        { auth: true }
      )
      .get(
        "/feed",
        ({ user }) => {
          // @ts-expect-error user may be null with "optional"
          user.email;
          return user?.email ?? null;
        },
        { auth: "optional" }
      )
      .get("/public", (context) => {
        // @ts-expect-error user is absent without a guard
        context.user;
        return "ok";
      });

    app.auth.api satisfies object;
    // @ts-expect-error a guard is true or "optional"
    app.get("/bad", () => "no", { auth: false });
    return app;
  };

  // The fixture schema has no twoFactor tables: only the types are checked here.
  expect(buildApp).toThrow("Auth schema out of date");
});

it("leaves auth out of apps without auth", () => {
  const app = new Lyn(TEST_LYN_CONFIG);
  expect(() => {
    // @ts-expect-error app.auth is unusable without auth
    app.auth.api;
  }).toThrow();
});

it("types role and permission guards from the enabled plugins", () => {
  const buildApp = () =>
    withAuthEnv(
      () =>
        new Lyn({
          ...TEST_LYN_CONFIG,
          database: { schema: fullAuthSchema, url: "postgres://lyn:lyn@127.0.0.1:1/lyn" },
          auth: defineAuth(fullAuthConfig),
        })
    )
      .delete(
        "/orgs/:id",
        ({ organizationId, user, session }) => {
          organizationId satisfies string;
          user.role satisfies string | null | undefined;
          session.activeOrganizationId satisfies string | null | undefined;
          return { organizationId };
        },
        {
          params: z.object({ id: z.string() }),
          auth: { permission: { organization: ["delete"] }, organization: { param: "id" } },
        }
      )
      .get("/admin", ({ user }) => ({ banned: user.banned }), { auth: { role: "admin" } })
      // @ts-expect-error the organization id must come from a declared param
      .get("/orgs/:id", () => "x", { auth: { permission: {}, organization: { param: "nope" } } });

  const withoutPlugins = () =>
    withAuthEnv(
      () =>
        new Lyn({
          ...TEST_LYN_CONFIG,
          database: { schema: fullAuthSchema, url: "postgres://lyn:lyn@127.0.0.1:1/lyn" },
          auth: defineAuth({ emailAndPassword: true }),
        })
    )
      // @ts-expect-error role guards need admin
      .get("/admin", () => "x", { auth: { role: "admin" } })
      // @ts-expect-error permission guards need organization
      .get("/org", () => "x", { auth: { permission: {}, organization: "active" } });

  expect(buildApp).not.toThrow();
  expect(withoutPlugins).not.toThrow();
});

it("[OPENAPI/AC-7] requires a title and a version in openapi.info", () => {
  new Lyn({ ...TEST_LYN_CONFIG, openapi: { info: { title: "Shop", version: "1.0.0" } } });
  new Lyn({ ...TEST_LYN_CONFIG, openapi: { path: "/spec.json", info: { title: "Shop", version: "1.0.0" } } });
  // @ts-expect-error version is required
  new Lyn({ ...TEST_LYN_CONFIG, openapi: { info: { title: "Shop" } } });
  expect(true).toBe(true);
});

it("[OPENAPI/AC-20] takes the documentation page path inside openapi", () => {
  new Lyn({ ...TEST_LYN_CONFIG, openapi: { info: { title: "Shop", version: "1.0.0" }, ui: "/docs" } });
  const invalid = () => [
    // @ts-expect-error ui is a path
    new Lyn({ ...TEST_LYN_CONFIG, openapi: { info: { title: "Shop", version: "1.0.0" }, ui: true } }),
    // @ts-expect-error ui belongs to openapi
    new Lyn({ ...TEST_LYN_CONFIG, ui: "/docs" }),
  ];
  expect(invalid).toBeFunction();
});

it("[USAGE/AC-4] accepts common zod schemas in the body and types them", () => {
  new Lyn(TEST_LYN_CONFIG).post(
    "/events",
    ({ body }) => {
      body.kind satisfies "talk" | "workshop";
      body.id satisfies string;
      body.seats satisfies number;
      body.tags satisfies string[];
      body.contact satisfies string;
      body.site satisfies string | undefined;
      body.startsAt satisfies string;
      // @ts-expect-error a z.enum field only holds its values
      body.kind satisfies "meetup";
      return body;
    },
    {
      body: z.object({
        kind: z.enum(["talk", "workshop"]),
        id: z.uuid(),
        seats: z.number().int().default(10),
        tags: z.array(z.string()),
        contact: z.email(),
        site: z.url().optional(),
        startsAt: z.iso.datetime(),
      }),
    }
  );
  expect(true).toBe(true);
});

it("[USAGE/AC-4] accepts common zod schemas in query and params", () => {
  const app = new Lyn(TEST_LYN_CONFIG);
  app.get("/events", () => "x", { query: z.object({ kind: z.enum(["talk", "workshop"]) }) });
  app.get("/pages", () => "x", { query: z.object({ page: z.number().default(1) }) });
  app.get("/tags", () => "x", { query: z.object({ tags: z.array(z.string()) }) });
  app.get("/since", () => "x", { query: z.object({ since: z.iso.datetime() }) });
  app.get("/events/:id", () => "x", { params: z.object({ id: z.uuid() }) });
  app.get("/kinds/:kind", () => "x", { params: z.object({ kind: z.enum(["talk", "workshop"]) }) });
  expect(true).toBe(true);
});

it("[HTTP-METHODS/AC-3] types patch like put and keeps get bodiless", () => {
  const app = new Lyn(TEST_LYN_CONFIG);
  const chained = app
    .patch("/items/:id", ({ params, body, query }) => {
      params.id satisfies number;
      body.name satisfies string;
      query.dryRun satisfies boolean | undefined;
      return body;
    }, {
      params: z.object({ id: z.number() }),
      body: z.object({ name: z.string() }),
      query: z.object({ dryRun: z.boolean().optional() }),
    })
    .get("/items", () => []);
  chained satisfies Lyn;
  // @ts-expect-error get takes no body schema
  app.get("/catalog", () => [], { body: z.object({ name: z.string() }) });
  // @ts-expect-error ctx.db only exists with a database
  app.patch("/stock/:id", ({ db }) => db);
  expect(true).toBe(true);
});

it("[RESPONSE-SCHEMA/AC-1] types the handler's return value from the response schema", () => {
  const user = z.object({ id: z.string(), name: z.string() });
  const row = { id: "1", name: "Ada", passwordHash: "hash" };
  new Lyn(TEST_LYN_CONFIG)
    .get("/sync", () => row, { response: user })
    .get("/async", async () => row, { response: user })
    .get("/raw", () => new Response("raw"), { response: user })
    .post("/body", ({ body }) => ({ id: "1", name: body.name }), { body: z.object({ name: z.string() }), response: user })
    // @ts-expect-error name is missing from the returned value
    .get("/missing", () => ({ id: "1" }), { response: user })
    // @ts-expect-error id must be a string
    .get("/async-wrong", async () => ({ id: 1, name: "Ada" }), { response: user })
    .get("/free", () => ({ anything: true }));
});

it("[ERRORS/AC-7] build only exists once code, status and message are set", () => {
  const complete = ErrorBuilder.notFound("POST_NOT_FOUND", "Post not found");
  const error: LynError = complete.build();
  const code: string = error.code;
  const status: number = error.status;
  const headers: Headers = error.headers;
  ErrorBuilder.status(418).code("TEAPOT").message("teapot").cause({ id: 1 }).header("X-A", "1").build();
  ErrorBuilder.code("TEAPOT").message("teapot").status(418).build();

  // @ts-expect-error code and message are missing
  ErrorBuilder.status(404).build();
  // @ts-expect-error message is missing
  ErrorBuilder.status(404).code("NOT_FOUND").build();
  // @ts-expect-error status is missing
  ErrorBuilder.code("NOT_FOUND").message("Not found").build();
  // @ts-expect-error a shortcut needs a code and a message
  ErrorBuilder.notFound("NOT_FOUND");
  // @ts-expect-error code is readonly
  error.code = "OTHER";
  // @ts-expect-error status is readonly
  error.status = 200;
  // @ts-expect-error headers is readonly
  error.headers = new Headers();

  expect({ code, status, headers: headers instanceof Headers }).toEqual({ code: "POST_NOT_FOUND", status: 404, headers: true });
});
