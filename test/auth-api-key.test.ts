import { defineAuth, type AuthConfig, type AuthEmail } from "#lyn/auth";
import { Lyn, LynAuthError } from "#lyn/index";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "bun:test";
import { SQL } from "bun";
import {
  AUTH_ENV,
  authRequest,
  createTables,
  dropTables,
  signIn,
  signUpVerified,
  TEST_DATABASE_URL,
  withEnv,
} from "test/auth-helpers";
import { TEST_LYN_CONFIG } from "test/constantsTest";
import { fullAuthConfig } from "test/fixtures/auth-full";
import * as fullAuthSchema from "test/fixtures/auth-full-schema";
import { createTestClient } from "testing/utilsTest";

const UNREACHABLE_DATABASE_URL = "postgres://lyn:lyn@127.0.0.1:1/lyn";
const CUSTOM_HEADER = "x-acme-key";

const runningApps: { stop: () => Promise<void> }[] = [];

const createApp = <const TApiKey extends AuthConfig["apiKey"]>(apiKey: TApiKey, url = TEST_DATABASE_URL!) => {
  const emails: AuthEmail[] = [];
  const app = withEnv(AUTH_ENV, () =>
    new Lyn({
      ...TEST_LYN_CONFIG,
      database: { schema: fullAuthSchema, url },
      auth: defineAuth({
        ...fullAuthConfig,
        apiKey,
        email: { send: async (email) => void emails.push(email) },
      }),
      openapi: { info: { title: "Acme", version: "1.0.0" } },
    }).get("/me", ({ user }) => ({ id: user.id }), { auth: true })
  );
  runningApps.push(app);
  return { app, emails };
};

type AuthApp = Parameters<typeof signUpVerified>[0];

const signedInUserId = async (app: AuthApp, emails: AuthEmail[]) => {
  const email = await signUpVerified(app, emails);
  const { response } = await signIn(app, email);
  const { user } = (await response.json()) as { user: { id: string } };
  return user.id;
};

describe.skipIf(!TEST_DATABASE_URL)("[AUTH-APIKEY] configurable API key header (Postgres)", () => {
  const sql = new SQL(TEST_DATABASE_URL ?? "");

  beforeAll(() => createTables(sql, fullAuthSchema));

  afterEach(async () => {
    for (const app of runningApps.splice(0)) await app.stop();
  });

  afterAll(async () => {
    await dropTables(sql, fullAuthSchema);
    await sql.close();
  });

  it("[AUTH-APIKEY/AC-1] accepts the key in the configured header only", async () => {
    const { app, emails } = createApp({ apiKeyHeaders: CUSTOM_HEADER });
    const userId = await signedInUserId(app, emails);
    const { key } = await app.auth.api.createApiKey({ body: { userId } });

    const me = await authRequest(app, "/me", { headers: { [CUSTOM_HEADER]: key } });
    const withDefaultHeader = await authRequest(app, "/me", { headers: { "x-api-key": key } });

    expect(me.status).toBe(200);
    expect(await me.json()).toEqual({ id: userId });
    expect(withDefaultHeader.status).toBe(401);
  });

  it("[AUTH-APIKEY] keeps keys hashed and sessions on when unsafe options get past the types", async () => {
    const unsafe = {
      apiKeyHeaders: CUSTOM_HEADER,
      disableKeyHashing: true,
      enableSessionForAPIKeys: false,
    };
    const { app, emails } = createApp(unsafe);
    const userId = await signedInUserId(app, emails);
    const { key } = await app.auth.api.createApiKey({ body: { userId } });

    const stored = await sql`select key from apikey where reference_id = ${userId}`;
    const me = await authRequest(app, "/me", { headers: { [CUSTOM_HEADER]: key } });

    expect(stored).toHaveLength(1);
    expect(stored[0].key).not.toBe(key);
    expect(me.status).toBe(200);
  });

  it("[AUTH-APIKEY/AC-2] accepts the key in any of several configured headers", async () => {
    const { app, emails } = createApp({ apiKeyHeaders: ["x-a", "x-b"] });
    const userId = await signedInUserId(app, emails);
    const { key } = await app.auth.api.createApiKey({ body: { userId } });

    for (const header of ["x-a", "x-b"]) {
      const me = await authRequest(app, "/me", { headers: { [header]: key } });
      expect(me.status).toBe(200);
      expect(await me.json()).toEqual({ id: userId });
    }
  });

  const keyCountOf = async (userId: string) =>
    (await sql`select count(*)::int as count from apikey where reference_id = ${userId}`)[0].count as number;

  it("[AUTH-APIKEY/AC-5] refuses a key alone on the auth endpoints, so it cannot create keys", async () => {
    const { app, emails } = createApp(true);
    const userId = await signedInUserId(app, emails);
    const { key } = await app.auth.api.createApiKey({ body: { userId } });

    const create = await authRequest(app, "/api/auth/api-key/create", { body: {}, headers: { "x-api-key": key } });

    expect(create.status).toBe(401);
    expect(await keyCountOf(userId)).toBe(1);
  });

  it("[AUTH-APIKEY/AC-6] refuses an admin's key on the admin endpoints", async () => {
    const { app, emails } = createApp(true);
    const adminId = await signedInUserId(app, emails);
    const otherId = await signedInUserId(app, emails);
    await sql`update "user" set role = 'admin' where id = ${adminId}`;
    const { key } = await app.auth.api.createApiKey({ body: { userId: adminId } });

    const setRole = await authRequest(app, "/api/auth/admin/set-role", {
      body: { userId: otherId, role: "admin" },
      headers: { "x-api-key": key },
    });
    const [other] = await sql`select role from "user" where id = ${otherId}`;

    expect(setRole.status).toBe(401);
    expect(other.role).not.toBe("admin");
  });

  it("[AUTH-APIKEY/AC-7] uses the cookie session on the auth endpoints when a key header comes with it", async () => {
    const { app, emails } = createApp(true);
    const email = await signUpVerified(app, emails);
    const { response, cookie } = await signIn(app, email);
    const { user } = (await response.json()) as { user: { id: string } };
    const otherId = await signedInUserId(app, emails);
    const { key } = await app.auth.api.createApiKey({ body: { userId: otherId } });

    const session = await authRequest(app, "/api/auth/get-session", { cookie, headers: { "x-api-key": key } });

    expect(session.status).toBe(200);
    expect(((await session.json()) as { user: { id: string } }).user.id).toBe(user.id);
  });

  it("[AUTH-APIKEY/AC-8] ignores every configured key header on the auth endpoints", async () => {
    const { app, emails } = createApp({ apiKeyHeaders: ["x-a", "x-b"] });
    const userId = await signedInUserId(app, emails);
    const { key } = await app.auth.api.createApiKey({ body: { userId } });

    for (const header of ["x-a", "x-b"]) {
      const create = await authRequest(app, "/api/auth/api-key/create", { body: {}, headers: { [header]: key } });
      expect(create.status).toBe(401);
    }
    expect(await keyCountOf(userId)).toBe(1);
  });
});

describe("[AUTH-APIKEY] OpenAPI and types", () => {
  it("[AUTH-APIKEY/AC-3] documents the configured header in the API key scheme", async () => {
    const { app } = createApp({ apiKeyHeaders: CUSTOM_HEADER }, UNREACHABLE_DATABASE_URL);

    const response = await createTestClient(app).get("/openapi.json");
    const spec = (await response.json()) as {
      components?: { securitySchemes?: Record<string, Record<string, unknown>> };
    };
    const apiKeySchemes = Object.values(spec.components?.securitySchemes ?? {}).filter(
      (scheme) => scheme.type === "apiKey" && scheme.in === "header"
    );

    expect(response.status).toBe(200);
    expect(apiKeySchemes).toEqual([{ type: "apiKey", in: "header", name: CUSTOM_HEADER }]);
  });

  it.each([[""], [[]], [["x-a", ""]]])("[AUTH-APIKEY] refuses apiKeyHeaders %p", (apiKeyHeaders) => {
    const invalid = { apiKeyHeaders } as { apiKeyHeaders: string | string[] };
    expect(() => defineAuth({ emailAndPassword: true, apiKey: invalid })).toThrow(LynAuthError);
  });

  it("[AUTH-APIKEY/AC-4] types the header option and refuses weakening options", () => {
    defineAuth({ emailAndPassword: true, apiKey: { apiKeyHeaders: CUSTOM_HEADER } });
    defineAuth({ emailAndPassword: true, apiKey: { apiKeyHeaders: ["x-a", "x-b"] } });
    defineAuth({ emailAndPassword: true, apiKey: true });
    defineAuth({ emailAndPassword: true, apiKey: { schema: {} } });

    // @ts-expect-error API keys stay hashed
    defineAuth({ emailAndPassword: true, apiKey: { disableKeyHashing: true } });
    // @ts-expect-error API keys always open a session for guarded routes
    defineAuth({ emailAndPassword: true, apiKey: { enableSessionForAPIKeys: false } });
    // @ts-expect-error the key is read from the configured headers only
    defineAuth({ emailAndPassword: true, apiKey: { customAPIKeyGetter: () => null } });

    expect(true).toBe(true);
  });
});

const AUTH_DOCS = `${import.meta.dir}/../docs/integrations/auth.md`;
const SECURITY_CHECKLIST = `${import.meta.dir}/../docs/guides/security-checklist.md`;

it("[AUTH-APIKEY/AC-9] the docs say a key never works on the auth endpoints", async () => {
  const auth = await Bun.file(AUTH_DOCS).text();
  const checklist = await Bun.file(SECURITY_CHECKLIST).text();

  expect(auth).toContain("A key never works on the auth endpoints");
  expect(checklist).toContain("a key only works on your guarded routes, never on the auth endpoints");
});
