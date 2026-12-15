import { Lyn, z } from "@rouret/lyn";
import { defineAuth, type AuthEmail } from "@rouret/lyn/auth";
import { afterAll, beforeAll, describe, expect, it } from "bun:test";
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
import * as schema from "test/fixtures/auth-full-schema";

const TRUSTED = { origin: AUTH_ENV.BETTER_AUTH_URL };

const createApp = (emails: AuthEmail[]) =>
  withEnv(AUTH_ENV, () =>
    new Lyn({
      ...TEST_LYN_CONFIG,
      database: { schema, url: TEST_DATABASE_URL! },
      auth: defineAuth({
        emailAndPassword: true,
        organization: true,
        admin: true,
        email: { send: async (email) => void emails.push(email) },
      }),
    })
      .get("/me", ({ user }) => ({ email: user.email, role: user.role ?? null }), { auth: true })
      .get("/admin/stats", () => ({ users: "many" }), { auth: { role: "admin" } })
      .post(
        "/orgs/:id/projects",
        ({ organizationId, body }) => ({ organizationId, name: body.name }),
        {
          params: z.object({ id: z.string() }),
          body: z.object({ name: z.string() }),
          auth: { permission: { organization: ["update"] }, organization: { param: "id" } },
        }
      )
  );

describe.skipIf(!TEST_DATABASE_URL)("[USAGE/AC-1] SaaS profile (Postgres)", () => {
  const sql = new SQL(TEST_DATABASE_URL ?? "");
  const emails: AuthEmail[] = [];
  let app: ReturnType<typeof createApp>;

  const signedInUser = async () => {
    const email = await signUpVerified(app, emails);
    const { cookie } = await signIn(app, email);
    return { email, cookie };
  };

  beforeAll(async () => {
    await createTables(sql, schema);
    app = createApp(emails);
  });

  afterAll(async () => {
    await app.stop();
    await dropTables(sql, schema);
    await sql.close();
  });

  it("[USAGE/AC-1] signs up, signs in and calls a guarded route with the session cookie", async () => {
    expect((await authRequest(app, "/me")).status).toBe(401);
    const { email, cookie } = await signedInUser();

    const me = await authRequest(app, "/me", { cookie });

    expect(me.status).toBe(200);
    expect(await me.json()).toEqual({ email, role: "user" });
  });

  it("[USAGE/AC-1] refuses a role guard until the user is an admin", async () => {
    const { email, cookie } = await signedInUser();

    expect((await authRequest(app, "/admin/stats", { cookie })).status).toBe(403);
    await sql`update "user" set role = 'admin' where email = ${email}`;
    expect((await authRequest(app, "/admin/stats", { cookie })).status).toBe(200);
  });

  it("[USAGE/AC-1] checks an organization permission: owner allowed, stranger 404", async () => {
    const owner = await signedInUser();
    const stranger = await signedInUser();
    const created = await authRequest(app, "/api/auth/organization/create", {
      body: { name: "Acme", slug: `acme-${crypto.randomUUID()}` },
      cookie: owner.cookie,
      headers: TRUSTED,
    });
    const { id } = (await created.json()) as { id: string };
    const createProject = (cookie: string) =>
      authRequest(app, `/orgs/${id}/projects`, { body: { name: "Launch" }, cookie, headers: TRUSTED });

    const asOwner = await createProject(owner.cookie);
    expect(asOwner.status).toBe(201);
    expect(await asOwner.json()).toEqual({ organizationId: id, name: "Launch" });
    expect((await createProject(stranger.cookie)).status).toBe(404);
  });

  it("[USAGE/AC-1] refuses a cookie-authenticated write from an untrusted origin", async () => {
    const { cookie } = await signedInUser();

    const response = await authRequest(app, "/orgs/any/projects", {
      body: { name: "Launch" },
      cookie,
      headers: { origin: "https://evil.example.com" },
    });

    expect(response.status).toBe(403);
    expect(await response.json()).toMatchObject({ code: "CSRF" });
  });
});
