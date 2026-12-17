import { defineAuth, type AuthEmail } from "#lyn/auth";
import { Lyn, z } from "#lyn/index";
import { logger } from "#lyn/logger";
import { afterAll, afterEach, beforeAll, describe, expect, it, spyOn } from "bun:test";
import { SQL } from "bun";
import {
  AUTH_ENV,
  authRequest,
  createTables,
  dropTables,
  PASSWORD,
  signIn,
  signUpVerified,
  TEST_DATABASE_URL,
  uniqueIp,
  withEnv,
} from "test/auth-helpers";
import { TEST_LYN_CONFIG } from "test/constantsTest";
import { fullAuthConfig } from "test/fixtures/auth-full";
import * as fullAuthSchema from "test/fixtures/auth-full-schema";

const SPOOFED_IP = "1.2.3.4";
const LOG_LEVELS = ["info", "warn", "error", "fatal"] as const;

const runningApps: { stop: () => Promise<void> }[] = [];

const createApp = () => {
  const emails: AuthEmail[] = [];
  const app = withEnv(AUTH_ENV, () =>
    new Lyn({
      ...TEST_LYN_CONFIG,
      database: { schema: fullAuthSchema, url: TEST_DATABASE_URL! },
      auth: defineAuth({ ...fullAuthConfig, email: { send: async (email) => void emails.push(email) } }),
    }).post(
      "/login",
      async ({ auth, body, request }) => {
        const { token } = await auth.api.signInEmail({ body, headers: request.headers });
        return { token };
      },
      { body: z.object({ email: z.string(), password: z.string() }) }
    )
  );
  runningApps.push(app);
  return { app, emails };
};

// Children (internal, request, audit) inherit the root's level methods, so spying on the root sees every line.
const loggedLines = async (run: () => Promise<unknown>) => {
  const previousLevel = logger.level;
  logger.level = "info";
  const spies = LOG_LEVELS.map((level) => spyOn(logger, level).mockImplementation(() => {}));
  try {
    await run();
    return spies.flatMap((spy) => spy.mock.calls.map((call) => JSON.stringify(call)));
  } finally {
    for (const spy of spies) spy.mockRestore();
    logger.level = previousLevel;
  }
};

describe.skipIf(!TEST_DATABASE_URL)("[AUTH] hardening (Postgres)", () => {
  const sql = new SQL(TEST_DATABASE_URL ?? "");

  beforeAll(() => createTables(sql, fullAuthSchema));

  afterEach(async () => {
    for (const app of runningApps.splice(0)) await app.stop();
  });

  afterAll(async () => {
    await dropTables(sql, fullAuthSchema);
    await sql.close();
  });

  it("[AUTH/AC-1] never logs the email of a sign-up for an existing account", async () => {
    const { app, emails } = createApp();
    const email = await signUpVerified(app, emails);

    const lines = await loggedLines(() =>
      authRequest(app, "/api/auth/sign-up/email", { body: { email, password: PASSWORD, name: "Ada" } })
    );

    expect(lines.length).toBeGreaterThan(0);
    expect(lines.filter((line) => line.includes(email))).toEqual([]);
  });

  it("[AUTH/AC-2] does not let a client choose the IP better-auth records from a user route", async () => {
    const { app, emails } = createApp();
    const email = await signUpVerified(app, emails);

    const response = await authRequest(app, "/login", {
      body: { email, password: PASSWORD },
      headers: { "x-lyn-client-ip": SPOOFED_IP },
    });
    const { token } = (await response.json()) as { token: string };
    const [session] = await sql`select ip_address from session where token = ${token}`;

    expect(response.status).toBe(201);
    expect(session).toBeDefined();
    expect(session.ip_address).not.toBe(SPOOFED_IP);
  });

  it("[AUTH/AC-3] rate limits organization invitations per client", async () => {
    const { app, emails } = createApp();
    const owner = await signIn(app, await signUpVerified(app, emails));
    const created = await authRequest(app, "/api/auth/organization/create", {
      body: { name: "Acme", slug: `acme-${crypto.randomUUID()}` },
      cookie: owner.cookie,
      headers: { origin: AUTH_ENV.BETTER_AUTH_URL },
    });
    const { id } = (await created.json()) as { id: string };
    const ip = uniqueIp();

    const invite = (n: number) =>
      authRequest(app, "/api/auth/organization/invite-member", {
        body: { email: `invitee-${n}-${crypto.randomUUID()}@example.com`, role: "member", organizationId: id },
        cookie: owner.cookie,
        headers: { origin: AUTH_ENV.BETTER_AUTH_URL },
        ip,
      });
    const statuses = [];
    for (const n of [1, 2, 3, 4]) statuses.push((await invite(n)).status);

    expect(statuses.slice(0, 3)).toEqual([200, 200, 200]);
    expect(statuses[3]).toBe(429);
  });
});

it("[AUTH/AC-4] the security checklist describes the hardening", async () => {
  const checklist = await Bun.file(`${import.meta.dir}/../docs/guides/security-checklist.md`).text();

  expect(checklist).toContain("emails are redacted");
  expect(checklist).toContain("`x-lyn-client-ip`");
  expect(checklist).toContain("organization invitations");
});
