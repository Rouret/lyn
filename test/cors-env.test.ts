import { defineAuth } from "#lyn/auth";
import { Lyn } from "#lyn/index";
import { describe, expect, it } from "bun:test";
import { TEST_LYN_CONFIG } from "test/constantsTest";
import * as authSchema from "test/fixtures/auth-schema";

const ORIGINS_NAME = "LYN_TEST_CORS_ORIGINS";
const ALLOWED = "https://b.example";
const REFUSED = "https://c.example";
const UNREACHABLE_DATABASE_URL = "postgres://lyn:lyn@127.0.0.1:1/lyn";
const AUTH_ENV = {
  BETTER_AUTH_SECRET: "k3dP9vQ2xL7mN4wR8tY1zB6cF5hJ0sAa",
  BETTER_AUTH_URL: "http://localhost:3000",
};

const withEnv = <T>(values: Record<string, string | undefined>, run: () => T): T => {
  const previous = Object.fromEntries(Object.keys(values).map((name) => [name, Bun.env[name]]));
  const assign = (entries: Record<string, string | undefined>) => {
    for (const [name, value] of Object.entries(entries)) {
      if (value === undefined) delete Bun.env[name];
      else Bun.env[name] = value;
    }
  };
  assign(values);
  try {
    return run();
  } finally {
    assign(previous);
  }
};

const envConfig = { allowedOrigins: { name: ORIGINS_NAME, type: "string" } } as const;

const createApp = () =>
  new Lyn({
    ...TEST_LYN_CONFIG,
    env: envConfig,
    cors: (env) => ({ origin: env.allowedOrigins.split(",") }),
  }).get("/health", () => "ok");

const allowOriginFor = async (app: ReturnType<typeof createApp>, origin: string) =>
  (await app.handle(new Request("http://lyn.test/health", { headers: { origin } }))).headers.get(
    "access-control-allow-origin"
  );

describe("[CORS] cors from the typed env", () => {
  it("[CORS/AC-1] allows an origin listed in the env and refuses another", async () => {
    const app = withEnv({ [ORIGINS_NAME]: `https://a.example,${ALLOWED}` }, createApp);

    expect(await allowOriginFor(app, ALLOWED)).toBe(ALLOWED);
    expect(await allowOriginFor(app, REFUSED)).toBeNull();
  });

  it("[CORS/AC-2] passes the typed app.env to the cors function", () => {
    const build = () =>
      new Lyn({
        ...TEST_LYN_CONFIG,
        env: envConfig,
        cors: (env) => {
          env.allowedOrigins satisfies string;
          env.nodeEnv satisfies string;
          // @ts-expect-error undeclared variables are not passed to cors
          env.databaseUrl;
          return { origin: [env.allowedOrigins] };
        },
      });

    const buildWithWrongReturn = () =>
      new Lyn({
        ...TEST_LYN_CONFIG,
        env: envConfig,
        // @ts-expect-error the cors function returns a CorsConfig
        cors: (env) => ({ origins: env.allowedOrigins }),
      });

    expect(withEnv({ [ORIGINS_NAME]: ALLOWED }, build)).toBeInstanceOf(Lyn);
    expect(typeof buildWithWrongReturn).toBe("function");
  });

  it("[CORS/AC-3] refuses a wildcard origin with credentials from the function", () => {
    withEnv({ [ORIGINS_NAME]: ALLOWED }, () => {
      expect(
        () =>
          new Lyn({
            ...TEST_LYN_CONFIG,
            env: envConfig,
            cors: () => ({ origin: "*", credentials: true }),
          })
      ).toThrow('CORS origin "*" cannot be used with credentials: list the allowed origins instead');
    });
  });

  it.each([
    [{ origin: "*" as const }, 'cors.origin "*" cannot be used with auth'],
    [{ origin: [ALLOWED] }, "cors.credentials must be true with auth"],
  ])("[CORS/AC-4] auth refuses cors %p returned by the function", (cors, message) => {
    withEnv({ ...AUTH_ENV, [ORIGINS_NAME]: ALLOWED }, () => {
      expect(
        () =>
          new Lyn({
            ...TEST_LYN_CONFIG,
            env: envConfig,
            cors: () => cors,
            database: { schema: authSchema, url: UNREACHABLE_DATABASE_URL },
            auth: defineAuth({ emailAndPassword: true }),
          })
      ).toThrow(message);
    });
  });
});

const EXAMPLE_APP = `${import.meta.dir}/../examples/feedback-board/src/app.ts`;

it("[CORS/AC-5] the example builds cors from its typed env", async () => {
  const app = await Bun.file(EXAMPLE_APP).text();

  expect(app).toMatch(/cors: \(env\) =>/);
  expect(app).toContain("env.allowedOrigins");
  expect(app).not.toContain("Bun.env.ALLOWED_ORIGINS");
  expect(app).not.toContain("TODO(lyn)");
});

describe("[CORS] cors function with auth", () => {
  const createAuthApp = (cors: () => { origin: "*" | string[]; credentials?: boolean; allowedHeaders?: string[] }) =>
    new Lyn({
      ...TEST_LYN_CONFIG,
      env: envConfig,
      cors,
      database: { schema: authSchema, url: UNREACHABLE_DATABASE_URL },
      auth: defineAuth({ emailAndPassword: true }),
    });

  it("[CORS] calls the function once when auth also reads it", () => {
    let calls = 0;
    withEnv({ ...AUTH_ENV, [ORIGINS_NAME]: ALLOWED }, () =>
      createAuthApp(() => {
        calls += 1;
        return { origin: [ALLOWED], credentials: true, allowedHeaders: ["content-type"] };
      })
    );

    expect(calls).toBe(1);
  });

  it("[CORS] reports the cors error before the auth error", () => {
    withEnv({ ...AUTH_ENV, [ORIGINS_NAME]: ALLOWED }, () => {
      expect(() => createAuthApp(() => ({ origin: "*", credentials: true }))).toThrow(
        'CORS origin "*" cannot be used with credentials: list the allowed origins instead'
      );
    });
  });
});
