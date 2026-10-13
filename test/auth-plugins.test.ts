import { defineAuth, type AuthConfig, type AuthEmail } from "#lyn/auth";
import { Lyn, z } from "#lyn/index";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "bun:test";
import { SQL } from "bun";
import {
  AUTH_ENV,
  authRequest,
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
import { fullAuthConfig } from "test/fixtures/auth-full";
import * as fullAuthSchema from "test/fixtures/auth-full-schema";

const runningApps: { stop: () => Promise<void> }[] = [];

const createApp = (overrides: Partial<AuthConfig> = {}) => {
  const emails: AuthEmail[] = [];
  const app = withEnv(AUTH_ENV, () =>
    new Lyn({
      ...TEST_LYN_CONFIG,
      database: { schema: fullAuthSchema, url: TEST_DATABASE_URL! },
      auth: defineAuth({
        ...fullAuthConfig,
        email: { send: async (email) => void emails.push(email) },
        ...overrides,
      }),
    })
      .get("/me", ({ user }) => ({ id: user.id, role: user.role ?? null }), { auth: true })
      .post("/notes", ({ user }) => ({ userId: user.id }), { auth: true })
      .get("/admin", ({ user }) => ({ id: user.id }), { auth: { role: "admin" } })
      .delete("/orgs/:id", ({ organizationId }) => ({ organizationId }), {
        params: z.object({ id: z.string() }),
        auth: { permission: { organization: ["delete"] }, organization: { param: "id" } },
      })
  );
  runningApps.push(app);
  return { app, emails };
};

type App = ReturnType<typeof createApp>["app"];

const signedInUser = async (app: App, emails: AuthEmail[]) => {
  const email = await signUpVerified(app, emails);
  const { response, cookie } = await signIn(app, email);
  const { user } = (await response.json()) as { user: { id: string } };
  return { email, cookie, userId: user.id, token: response.headers.get("set-auth-token") };
};

describe.skipIf(!TEST_DATABASE_URL)("auth plugins (Postgres)", () => {
  const sql = new SQL(TEST_DATABASE_URL ?? "");

  beforeAll(() => createTables(sql, fullAuthSchema));

  afterEach(async () => {
    for (const app of runningApps.splice(0)) await app.stop();
  });

  afterAll(async () => {
    await dropTables(sql, fullAuthSchema);
    await sql.close();
  });

  it("signs in with a magic link", async () => {
    const { app, emails } = createApp();
    const email = uniqueEmail();

    await authRequest(app, "/api/auth/sign-in/magic-link", { body: { email } });
    await flushEmails();
    const link = emails.find((sent) => sent.to === email);
    expect(link?.kind).toBe("magic-link");
    const verify = await authRequest(app, pathOf(link!.url!));

    expect((await authRequest(app, "/me", { cookie: cookieOf(verify) })).status).toBe(200);
  });

  it("signs in with an email code", async () => {
    const { app, emails } = createApp();
    const email = uniqueEmail();

    await authRequest(app, "/api/auth/email-otp/send-verification-otp", {
      body: { email, type: "sign-in" },
    });
    await flushEmails();
    const code = emails.find((sent) => sent.to === email);
    expect(code?.kind).toBe("email-otp");
    expect(code?.url).toBeUndefined();
    const signedIn = await authRequest(app, "/api/auth/sign-in/email-otp", {
      body: { email, otp: code!.otp },
    });

    expect(signedIn.status).toBe(200);
    expect((await authRequest(app, "/me", { cookie: cookieOf(signedIn) })).status).toBe(200);
  });

  it("accepts a bearer token, without the cookie Origin rule", async () => {
    const { app, emails } = createApp();
    const { token } = await signedInUser(app, emails);
    const headers = { authorization: `Bearer ${token}`, origin: "https://evil.example.com" };

    expect(token).toBeString();
    expect((await authRequest(app, "/notes", { body: {}, headers })).status).toBe(201);
  });

  it("accepts an API key", async () => {
    const { app, emails } = createApp();
    const { userId } = await signedInUser(app, emails);
    const { key } = await app.auth.api.createApiKey({ body: { userId } });

    const me = await authRequest(app, "/me", { headers: { "x-api-key": key } });

    expect(me.status).toBe(200);
    expect(await me.json()).toMatchObject({ id: userId });
  });

  it("checks roles in the database", async () => {
    const { app, emails } = createApp();
    const { email, cookie } = await signedInUser(app, emails);

    expect((await authRequest(app, "/admin")).status).toBe(401);
    expect((await authRequest(app, "/admin", { cookie })).status).toBe(403);
    await sql`update "user" set role = 'admin' where email = ${email}`;
    expect((await authRequest(app, "/admin", { cookie })).status).toBe(200);
  });

  it("checks organization permissions: 404 for strangers, 403 for members without it", async () => {
    const { app, emails } = createApp();
    const owner = await signedInUser(app, emails);
    const member = await signedInUser(app, emails);
    const stranger = await signedInUser(app, emails);
    const created = await authRequest(app, "/api/auth/organization/create", {
      body: { name: "Acme", slug: `acme-${crypto.randomUUID()}` },
      cookie: owner.cookie,
      headers: { origin: AUTH_ENV.BETTER_AUTH_URL },
    });
    const { id } = (await created.json()) as { id: string };
    await app.auth.api.addMember({ body: { userId: member.userId, organizationId: id, role: "member" } });
    const remove = (cookie: string) =>
      authRequest(app, `/orgs/${id}`, { cookie, method: "DELETE", headers: { origin: AUTH_ENV.BETTER_AUTH_URL } });

    const asOwner = await remove(owner.cookie);
    expect(asOwner.status).toBe(204);
    expect((await remove(member.cookie)).status).toBe(403);
    const asStranger = await remove(stranger.cookie);
    expect(asStranger.status).toBe(404);
    expect(await asStranger.json()).toMatchObject({ code: "NOT_FOUND" });
  });

  it("emails organization invitations to the invitation page", async () => {
    const { app, emails } = createApp();
    const owner = await signedInUser(app, emails);
    const created = await authRequest(app, "/api/auth/organization/create", {
      body: { name: "Acme", slug: `acme-${crypto.randomUUID()}` },
      cookie: owner.cookie,
      headers: { origin: AUTH_ENV.BETTER_AUTH_URL },
    });
    const { id } = (await created.json()) as { id: string };
    const invitee = uniqueEmail();

    await authRequest(app, "/api/auth/organization/invite-member", {
      body: { email: invitee, role: "member", organizationId: id },
      cookie: owner.cookie,
      headers: { origin: AUTH_ENV.BETTER_AUTH_URL },
    });
    await flushEmails();

    const invitation = emails.find((sent) => sent.to === invitee);
    expect(invitation?.kind).toBe("organization-invitation");
    expect(invitation?.url).toStartWith("http://localhost:3000/invite?id=");
    expect(invitation?.subject).toContain("Acme");
  });

  it("enables TOTP with the app name as issuer", async () => {
    const { app, emails } = createApp({ appName: "Acme" });
    const { cookie } = await signedInUser(app, emails);

    const enabled = await authRequest(app, "/api/auth/two-factor/enable", {
      body: { password: PASSWORD },
      cookie,
      headers: { origin: AUTH_ENV.BETTER_AUTH_URL },
    });

    expect(enabled.status).toBe(200);
    expect(((await enabled.json()) as { totpURI: string }).totpURI).toContain("issuer=Acme");
  });

  it("serves a JWKS and passkey registration options for the BETTER_AUTH_URL host", async () => {
    const { app, emails } = createApp();
    const { cookie } = await signedInUser(app, emails);

    const jwks = await authRequest(app, "/api/auth/jwks");
    const options = await authRequest(app, "/api/auth/passkey/generate-register-options", { cookie });

    expect(((await jwks.json()) as { keys: unknown[] }).keys).toBeArray();
    expect(await options.json()).toMatchObject({ rp: { id: "localhost" } });
  });

  it("keeps rate-limit counters in the database", async () => {
    const { app } = createApp();
    const ip = uniqueIp();
    const attempt = () =>
      authRequest(app, "/api/auth/sign-in/email", { body: { email: uniqueEmail(), password: PASSWORD }, ip });

    for (let index = 0; index < 5; index++) await attempt();

    expect((await attempt()).status).toBe(429);
    const [{ count }] = await sql`select count(*)::int as count from "rateLimit" where key like ${`${ip}%`}`;
    expect(count).toBeGreaterThan(0);
  });
});
