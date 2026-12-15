import { defineAuth, type AuthConfig, type AuthEmail, type BetterAuthPlugin } from "#lyn/auth";
import { Lyn, z } from "#lyn/index";
import { afterAll, afterEach, beforeAll, describe, expect, it, setSystemTime, spyOn } from "bun:test";
import { SQL } from "bun";
import {
  AUTH_ENV,
  authRequest,
  BASE_URL,
  cookieOf,
  createTables,
  dropTables,
  flushEmails,
  PASSWORD,
  pathOf,
  signIn,
  signUpVerified,
  TEST_DATABASE_URL,
  uniqueEmail,
  uniqueIp,
  withEnv,
} from "test/auth-helpers";
import { TEST_LYN_CONFIG } from "test/constantsTest";
import * as authSchema from "test/fixtures/auth-schema";

const UNREACHABLE_DATABASE_URL = "postgres://lyn:lyn@127.0.0.1:1/lyn";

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
      .patch("/notes/:id", ({ user, params }) => ({ id: params.id, userId: user.id }), { auth: true })
  );
  runningApps.push(app);
  return { app, emails };
};

describe.skipIf(!TEST_DATABASE_URL)("auth (Postgres)", () => {
  const sql = new SQL(TEST_DATABASE_URL ?? "");

  beforeAll(() => createTables(sql, authSchema));

  afterEach(async () => {
    for (const app of runningApps.splice(0)) await app.stop();
  });

  afterAll(async () => {
    await dropTables(sql, authSchema);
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
    expect(verification?.html).toContain(verification!.url!.replaceAll("&", "&amp;"));
    await authRequest(app, pathOf(verification!.url!));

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

  it("[HTTP-METHODS/AC-6] checks the Origin of cookie-authenticated PATCH", async () => {
    const { app, emails } = createAuthApp();
    const { cookie } = await signIn(app, await signUpVerified(app, emails));
    const patch = (origin: string) =>
      authRequest(app, "/notes/1", { method: "PATCH", cookie, headers: { origin } });

    expect((await patch(BASE_URL)).status).toBe(200);
    const crossOrigin = await patch("https://evil.example.com");
    expect(crossOrigin.status).toBe(403);
    expect(await crossOrigin.json()).toMatchObject({ code: "CSRF" });
  });

  it("[HTTP-METHODS/AC-7] answers 405 to HEAD on the auth routes", async () => {
    const { app, emails } = createAuthApp();
    const { cookie } = await signIn(app, await signUpVerified(app, emails));

    for (const path of ["/api/auth/get-session", "/api/auth/verify-email?token=x"]) {
      const response = await authRequest(app, path, { method: "HEAD", cookie });
      expect(response.status).toBe(405);
      expect(response.headers.get("allow")).not.toContain("HEAD");
      expect(response.headers.get("set-cookie")).toBeNull();
    }
    expect((await authRequest(app, "/me", { method: "HEAD" })).status).toBe(401);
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
    const token = new URL(reset!.url!).pathname.split("/").at(-1);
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

  it("turns a redirect thrown by auth.api into a 302", async () => {
    const { app } = createAuthApp();
    app.get("/verify", ({ auth }) =>
      auth.api.verifyEmail({ query: { token: "not-a-token", callbackURL: "/welcome" } })
    );

    const response = await authRequest(app, "/verify");

    expect(response.status).toBe(302);
    expect(response.headers.get("location")).toStartWith("/welcome?error=");
  });

  it("refuses to link a Google sign-in to an account whose email was never verified", async () => {
    const victim = uniqueEmail();
    let googleEmail = uniqueEmail();
    const { app } = createAuthApp({
      social: {
        google: {
          clientId: "google-client",
          clientSecret: "google-secret",
          getUserInfo: async () => ({
            user: { id: `google-${googleEmail}`, email: googleEmail, name: "Ada", emailVerified: true },
            data: { sub: `google-${googleEmail}` },
          }),
        },
      },
    });
    const fetchToken = spyOn(globalThis, "fetch").mockImplementation((async () =>
      Response.json({ access_token: "access", token_type: "Bearer", expires_in: 3600 })) as unknown as typeof fetch);
    const signInWithGoogle = async () => {
      const start = await authRequest(app, "/api/auth/sign-in/social", {
        body: { provider: "google", callbackURL: "/home" },
      });
      const { url } = (await start.json()) as { url: string };
      const state = new URL(url).searchParams.get("state");
      return authRequest(app, `/api/auth/callback/google?code=code&state=${state}`, { cookie: cookieOf(start) });
    };

    try {
      const newUser = await signInWithGoogle();
      expect(newUser.headers.get("location")).toBe("/home");
      expect(cookieOf(newUser)).toContain("lyn.session_token=");

      await authRequest(app, "/api/auth/sign-up/email", { body: { email: victim, password: PASSWORD, name: "Mallory" } });
      googleEmail = victim;
      const hijack = await signInWithGoogle();

      expect(hijack.status).toBe(302);
      expect(hijack.headers.get("location")).toContain("error=account_not_linked");
      expect(cookieOf(hijack)).not.toContain("lyn.session_token=");
      const accounts = await sql`select a.provider_id from account a join "user" u on u.id = a.user_id where u.email = ${victim}`;
      expect(accounts.map((row: { provider_id: string }) => row.provider_id)).toEqual(["credential"]);
    } finally {
      fetchToken.mockRestore();
    }
  });

  it("lets a client try again once its rate-limit window is over", async () => {
    const { app } = createAuthApp();
    const ip = uniqueIp();
    const attempt = () =>
      authRequest(app, "/api/auth/sign-in/email", { body: { email: uniqueEmail(), password: PASSWORD }, ip });

    for (let index = 0; index < 5; index++) await attempt();
    expect((await attempt()).status).toBe(429);
    try {
      setSystemTime(new Date(Date.now() + 61_000));
      expect((await attempt()).status).toBe(401);
    } finally {
      setSystemTime();
    }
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
