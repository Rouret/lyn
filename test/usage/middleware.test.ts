import { Lyn } from "@rouret/lyn";
import { defineAuth, type AuthEmail } from "@rouret/lyn/auth";
import { eq, pgTable, text, uuid } from "@rouret/lyn/db";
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

const tenants = pgTable("usage_tenants", {
  id: uuid().primaryKey().defaultRandom(),
  slug: text().notNull().unique(),
  name: text().notNull(),
});
const schema = { ...fullAuthSchema, tenants };

const runningApps: { stop: () => Promise<void> }[] = [];

const createApp = () => {
  const emails: AuthEmail[] = [];
  const app = withEnv(AUTH_ENV, () =>
    new Lyn({
      ...TEST_LYN_CONFIG,
      database: { schema, url: TEST_DATABASE_URL! },
      auth: defineAuth({ ...fullAuthConfig, email: { send: async (email) => void emails.push(email) } }),
    })
      .use(async ({ request, db, user, session }) => {
        user satisfies { id: string } | null;
        // @ts-expect-error user is null on routes without auth
        const unnarrowedUserId = () => user.id;
        void unnarrowedUserId;
        if (request.headers.get("x-new-tenant")) {
          await db.insert(tenants).values({ slug: "acme", name: "Duplicate" });
        }
        const slug = request.headers.get("x-tenant");
        if (!slug) return new Response(null, { status: 400 });
        const [tenant] = await db.select().from(tenants).where(eq(tenants.slug, slug));
        if (!tenant) return new Response(null, { status: 404 });
        return { tenant, viewerId: user?.id ?? null, sessionUserId: session?.userId ?? null };
      })
      .get("/public", ({ tenant, viewerId, sessionUserId }) => ({ tenant: tenant.name, viewerId, sessionUserId }))
      .get("/me", ({ tenant, viewerId, sessionUserId, user }) => ({ tenant: tenant.name, viewerId, sessionUserId, userId: user.id }), {
        auth: true,
      })
  );
  runningApps.push(app);
  return { app, emails };
};

describe.skipIf(!TEST_DATABASE_URL)("middleware on a real database with auth", () => {
  const sql = new SQL(TEST_DATABASE_URL ?? "");

  beforeAll(async () => {
    await createTables(sql, schema);
    await sql`insert into usage_tenants (slug, name) values ('acme', 'Acme Inc')`;
  });

  afterEach(async () => {
    for (const app of runningApps.splice(0)) await app.stop();
  });

  afterAll(async () => {
    await dropTables(sql, schema);
    await sql.close();
  });

  it("[MIDDLEWARE/AC-3] reads the database and sees the signed-in user on a route declaring auth", async () => {
    const { app, emails } = createApp();
    const email = await signUpVerified(app, emails);
    const { response, cookie } = await signIn(app, email);
    const { user } = (await response.json()) as { user: { id: string } };

    const me = await authRequest(app, "/me", { cookie, headers: { "x-tenant": "acme" } });

    expect(me.status).toBe(200);
    expect(await me.json()).toEqual({ tenant: "Acme Inc", viewerId: user.id, sessionUserId: user.id, userId: user.id });
  });

  it("[MIDDLEWARE/AC-3] sees a null user on a route without auth, even with a session cookie", async () => {
    const { app, emails } = createApp();
    const email = await signUpVerified(app, emails);
    const { cookie } = await signIn(app, email);

    const response = await authRequest(app, "/public", { cookie, headers: { "x-tenant": "acme" } });

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ tenant: "Acme Inc", viewerId: null, sessionUserId: null });
  });

  it("[MIDDLEWARE/AC-4] answers early from a database lookup", async () => {
    const { app } = createApp();

    const unknown = await authRequest(app, "/public", { headers: { "x-tenant": "globex" } });

    expect(unknown.status).toBe(404);
  });

  it("[MIDDLEWARE/AC-5] maps a database error thrown in a middleware through the database feature", async () => {
    const { app } = createApp();

    const response = await authRequest(app, "/public", { headers: { "x-tenant": "acme", "x-new-tenant": "1" } });

    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({ code: "CONFLICT" });
  });

  it("[MIDDLEWARE/AC-6] does not run when the route's auth guard answers 401", async () => {
    const { app } = createApp();

    const response = await authRequest(app, "/me", { headers: {} });

    expect(response.status).toBe(401);
  });
});
