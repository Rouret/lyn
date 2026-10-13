import { defineAuth, type AuthConfig, type AuthEmail, type BetterAuthPlugin } from "#lyn/auth";
import { Lyn, z } from "#lyn/index";
import { afterAll, afterEach, beforeAll, describe, expect, it, setSystemTime, spyOn } from "bun:test";
import { SQL } from "bun";
import { generateDrizzleJson, generateMigration } from "drizzle-kit/api";
import { TEST_LYN_CONFIG } from "test/constantsTest";
import * as authSchema from "test/fixtures/auth-schema";

const TEST_DATABASE_URL = Bun.env.TEST_DATABASE_URL;
const UNREACHABLE_DATABASE_URL = "postgres://lyn:lyn@127.0.0.1:1/lyn";
const BASE_URL = "http://localhost:3000";
const AUTH_ENV = {
  BETTER_AUTH_SECRET: "k3dP9vQ2xL7mN4wR8tY1zB6cF5hJ0sAa",
  BETTER_AUTH_URL: BASE_URL,
};
const PASSWORD = "correct horse battery staple";
const AUTH_TABLES = ["verification", "account", "session", "user"];

let nextIp = 1;
const uniqueIp = () => `203.0.113.${nextIp++}`;
let nextEmail = 1;
const uniqueEmail = () => `user${nextEmail++}-${crypto.randomUUID()}@example.com`;

const withEnv = <T>(values: Record<string, string>, run: () => T): T => {
  const previous = Object.fromEntries(Object.keys(values).map((name) => [name, Bun.env[name]]));
  Object.assign(Bun.env, values);
  try {
    return run();
  } finally {
    for (const [name, value] of Object.entries(previous)) {
      if (value === undefined) delete Bun.env[name];
      else Bun.env[name] = value;
    }
  }
};

const runningApps: { stop: () => Promise<void> }[] = [];

const createAuthApp = (authConfig: Partial<AuthConfig> = {}, url = TEST_DATABASE_URL!) => {
  const emails: AuthEmail[] = [];
  const app = withEnv(AUTH_ENV, () =>
    new Lyn({
      ...TEST_LYN_CONFIG,
      database: { schema: authSchema, url },
      auth: defineAuth({
        emailAndPassword: true,
        email: { send: async (email) => void emails.push(email) },
        ...authConfig,
        user: { additionalFields: { plan: { type: "string", defaultValue: "free", input: false } } },
      }),
    })
      .get("/me", ({ user, session }) => ({ id: user.id, plan: user.plan, sessionId: session.id }), {
        auth: true,
      })
      .post("/notes", ({ user, body }) => ({ ...body, userId: user.id }), {
        auth: true,
        body: z.object({ text: z.string() }),
      })
      .post("/feed", ({ user }) => ({ userId: user?.id ?? null }), { auth: "optional" })
  );
  runningApps.push(app);
  return { app, emails };
};

type App = ReturnType<typeof createAuthApp>["app"];

const authRequest = (
  app: App,
  path: string,
  { body, cookie, ip = uniqueIp(), headers = {} }: {
    body?: unknown;
    cookie?: string;
    ip?: string;
    headers?: Record<string, string>;
  } = {}
) =>
  app.handle(
    new Request(`${BASE_URL}${path}`, {
      method: body === undefined ? "GET" : "POST",
      headers: {
        ...(body === undefined ? {} : { "content-type": "application/json" }),
        ...(cookie ? { cookie } : {}),
        ...headers,
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    }),
    { ip }
  );

const cookieOf = (response: Response) =>
  response.headers
    .getSetCookie()
    .map((cookie) => cookie.split(";")[0])
    .join("; ");

const flushEmails = () => Bun.sleep(10);

const signUpVerified = async (app: App, emails: AuthEmail[], email = uniqueEmail()) => {
  await authRequest(app, "/api/auth/sign-up/email", { body: { email, password: PASSWORD, name: "Ada" } });
  await flushEmails();
  const verification = emails.find((sent) => sent.to === email && sent.kind === "verify-email");
  await authRequest(app, new URL(verification!.url).pathname + new URL(verification!.url).search);
  return email;
};

const signIn = async (app: App, email: string, ip = uniqueIp()) => {
  const response = await authRequest(app, "/api/auth/sign-in/email", {
    body: { email, password: PASSWORD },
    ip,
  });
  return { response, cookie: cookieOf(response) };
};

describe.skipIf(!TEST_DATABASE_URL)("auth (Postgres)", () => {
  const sql = new SQL(TEST_DATABASE_URL ?? "");

  const dropAuthTables = async () => {
    for (const table of AUTH_TABLES) await sql.unsafe(`drop table if exists "${table}" cascade`);
  };

  beforeAll(async () => {
    await dropAuthTables();
    const statements = await generateMigration(
      generateDrizzleJson({}),
      generateDrizzleJson(authSchema, undefined, undefined, "snake_case")
    );
    for (const statement of statements) await sql.unsafe(statement);
  });

  afterEach(async () => {
    for (const app of runningApps.splice(0)) await app.stop();
  });

  afterAll(async () => {
    await dropAuthTables();
    await sql.close();
  });

  it("signs up, verifies the email, signs in and reads the session", async () => {
    const { app, emails } = createAuthApp();
    const email = uniqueEmail();

    const signUp = await authRequest(app, "/api/auth/sign-up/email", {
      body: { email, password: PASSWORD, name: "Ada" },
    });
    expect(signUp.status).toBe(200);
    expect((await signIn(app, email)).response.status).toBe(403);

    await flushEmails();
    const verification = emails.find((sent) => sent.to === email);
    expect(verification?.kind).toBe("verify-email");
    expect(verification?.html).toContain(verification!.url.replaceAll("&", "&amp;"));
    const verifyUrl = new URL(verification!.url);
    await authRequest(app, verifyUrl.pathname + verifyUrl.search);

    const { response, cookie } = await signIn(app, email);
    expect(response.status).toBe(200);
    const me = await authRequest(app, "/me", { cookie });
    expect(me.status).toBe(200);
    expect(await me.json()).toMatchObject({ plan: "free" });
  });

  it("answers 401 without a session and after sign-out", async () => {
    const { app, emails } = createAuthApp();
    const { cookie } = await signIn(app, await signUpVerified(app, emails));

    expect((await authRequest(app, "/me")).status).toBe(401);
    await authRequest(app, "/api/auth/sign-out", { body: {}, cookie, headers: { origin: BASE_URL } });
    expect((await authRequest(app, "/me", { cookie })).status).toBe(401);
  });

  it("checks the Origin of cookie-authenticated writes", async () => {
    const { app, emails } = createAuthApp();
    const { cookie } = await signIn(app, await signUpVerified(app, emails));
    const write = (headers: Record<string, string>) =>
      authRequest(app, "/notes", { body: { text: "hi" }, cookie, headers });

    expect((await write({ origin: BASE_URL })).status).toBe(201);
    expect((await write({ "sec-fetch-site": "same-origin" })).status).toBe(201);
    expect((await write({})).status).toBe(201);
    const crossOrigin = await write({ origin: "https://evil.example.com" });
    expect(crossOrigin.status).toBe(403);
    expect(await crossOrigin.json()).toMatchObject({ code: "CSRF" });
    expect((await write({ origin: "null" })).status).toBe(403);
    expect((await write({ "sec-fetch-site": "cross-site" })).status).toBe(403);

    const optional = await authRequest(app, "/feed", {
      body: {},
      cookie,
      headers: { origin: "https://evil.example.com" },
    });
    expect(await optional.json()).toEqual({ userId: null });
  });

  it("forwards the refreshed session cookie", async () => {
    const { app, emails } = createAuthApp();
    const { cookie } = await signIn(app, await signUpVerified(app, emails));
    try {
      setSystemTime(new Date(Date.now() + 2 * 24 * 60 * 60 * 1000));
      const me = await authRequest(app, "/me", { cookie });
      expect(me.status).toBe(200);
      expect(me.headers.getSetCookie().some((set) => set.startsWith("lyn.session_token="))).toBe(true);
    } finally {
      setSystemTime();
    }
  });

  it("revokes sessions on password reset", async () => {
    const { app, emails } = createAuthApp();
    const email = await signUpVerified(app, emails);
    const { cookie } = await signIn(app, email);

    await authRequest(app, "/api/auth/request-password-reset", {
      body: { email, redirectTo: `${BASE_URL}/reset` },
    });
    await flushEmails();
    const reset = emails.find((sent) => sent.to === email && sent.kind === "reset-password");
    const token = new URL(reset!.url).pathname.split("/").at(-1);
    const resetResponse = await authRequest(app, "/api/auth/reset-password", {
      body: { newPassword: "another long passphrase", token },
    });

    expect(resetResponse.status).toBe(200);
    expect((await authRequest(app, "/me", { cookie })).status).toBe(401);
  });

  it("limits sign-in per client IP, ignoring an incoming x-lyn-client-ip", async () => {
    const { app } = createAuthApp();
    const ip = uniqueIp();
    const attempt = (attemptIp: string, index: number) =>
      authRequest(app, "/api/auth/sign-in/email", {
        body: { email: uniqueEmail(), password: PASSWORD },
        ip: attemptIp,
        headers: { "x-lyn-client-ip": `198.51.100.${index}` },
      });

    for (let index = 0; index < 5; index++) expect((await attempt(ip, index)).status).toBe(401);
    expect((await attempt(ip, 5)).status).toBe(429);
    expect((await attempt(uniqueIp(), 6)).status).toBe(401);
  });

  it("answers a duplicate sign-up like a new one", async () => {
    const { app, emails } = createAuthApp();
    const email = await signUpVerified(app, emails);

    const duplicate = await authRequest(app, "/api/auth/sign-up/email", {
      body: { email, password: PASSWORD, name: "Mallory" },
    });

    expect(duplicate.status).toBe(200);
  });

  it("hashes with argon2id, also for unknown emails", async () => {
    const { app } = createAuthApp();
    const hash = spyOn(Bun.password, "hash");
    try {
      await signIn(app, uniqueEmail());
      expect(hash).toHaveBeenCalledWith(expect.any(String), expect.objectContaining({ algorithm: "argon2id" }));
    } finally {
      hash.mockRestore();
    }
  });

  it("maps errors of auth.api calls in handlers and forwards their cookies", async () => {
    const { app, emails } = createAuthApp();
    const email = await signUpVerified(app, emails);
    app.post(
      "/login",
      async ({ auth, body, request, set }) => {
        const { headers, response } = await auth.api.signInEmail({
          body,
          headers: request.headers,
          returnHeaders: true,
        });
        for (const cookie of headers.getSetCookie()) set.headers.append("set-cookie", cookie);
        return { userId: response.user.id };
      },
      { body: z.object({ email: z.string(), password: z.string() }) }
    );

    const wrong = await authRequest(app, "/login", { body: { email, password: "wrong password!" } });
    const right = await authRequest(app, "/login", { body: { email, password: PASSWORD } });

    expect(wrong.status).toBe(401);
    expect(await wrong.json()).toMatchObject({ code: "INVALID_EMAIL_OR_PASSWORD" });
    expect(right.status).toBe(201);
    expect(right.headers.getSetCookie().some((set) => set.startsWith("lyn.session_token="))).toBe(true);
  });

  it("answers 500, not 401, when the database is down", async () => {
    const { app, emails } = createAuthApp();
    const { cookie } = await signIn(app, await signUpVerified(app, emails));
    const { app: offline } = createAuthApp({}, UNREACHABLE_DATABASE_URL);

    expect((await authRequest(offline, "/me", { cookie })).status).toBe(500);
  });

  it("waits for pending emails in stop()", async () => {
    let delivered = false;
    const { app } = createAuthApp({
      email: {
        send: async () => {
          await Bun.sleep(50);
          delivered = true;
        },
      },
    });

    await authRequest(app, "/api/auth/sign-up/email", {
      body: { email: uniqueEmail(), password: PASSWORD, name: "Ada" },
    });
    await app.stop();

    expect(delivered).toBe(true);
    runningApps.splice(runningApps.indexOf(app), 1);
  });

  it("keeps better-auth's origin check under NODE_ENV=test and TEST=1", async () => {
    const { app, emails } = withEnv({ NODE_ENV: "test", TEST: "1" }, () => createAuthApp());
    const { cookie } = await signIn(app, await signUpVerified(app, emails));

    const response = await authRequest(app, "/api/auth/sign-out", {
      body: {},
      cookie,
      headers: { origin: "https://evil.example.com" },
    });

    expect(response.status).toBe(403);
  });

  it("refuses to listen when a plugin turns a security check off", async () => {
    const disablesCsrf = {
      id: "disables-csrf",
      init: () => ({ context: { skipCSRFCheck: true } }),
    } satisfies BetterAuthPlugin;
    const { app } = createAuthApp({ plugins: [disablesCsrf] });

    await expect(app.listen()).rejects.toThrow(
      "A plugin changed auth settings Lyn sets for security: advanced.disableCSRFCheck"
    );
  });
});
