import { Lyn, z } from "@rouret/lyn";
import { pgTable, text, uuid } from "@rouret/lyn/db";
import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { SQL } from "bun";
import { createTables, dropTables, TEST_DATABASE_URL } from "test/auth-helpers";
import { TEST_LYN_CONFIG } from "test/constantsTest";
import { createTestClient } from "testing/utilsTest";

const accounts = pgTable("usage_accounts", {
  id: uuid().primaryKey().defaultRandom(),
  email: text().notNull(),
  passwordHash: text().notNull(),
});
const schema = { accounts };

const publicAccount = z.object({ id: z.uuid(), email: z.email() });

describe.skipIf(!TEST_DATABASE_URL)("typed response on a real database", () => {
  const sql = new SQL(TEST_DATABASE_URL!);

  beforeAll(async () => {
    await createTables(sql, schema);
  });

  afterAll(async () => {
    await dropTables(sql, schema);
    await sql.close();
  });

  it("[RESPONSE-SCHEMA/AC-2] never sends the columns the response schema leaves out", async () => {
    const app = new Lyn({ ...TEST_LYN_CONFIG, database: { schema, url: TEST_DATABASE_URL! } })
      .post(
        "/accounts",
        async ({ db, body }) => {
          const [account] = await db
            .insert(accounts)
            .values({ email: body.email, passwordHash: "argon2-stored-hash" })
            .returning();
          return account!;
        },
        { body: z.object({ email: z.email() }), response: publicAccount }
      )
      .get(
        "/accounts",
        async ({ db }) => db.select().from(accounts),
        { response: z.array(publicAccount) }
      );
    const client = createTestClient(app);

    const created = await client.post("/accounts", { email: "ada@example.com" });
    const listed = await client.get("/accounts");

    expect(created.status).toBe(201);
    const account = (await created.json()) as Record<string, unknown>;
    expect(Object.keys(account).sort()).toEqual(["email", "id"]);
    expect(await listed.json()).toEqual([account]);
    expect(JSON.stringify(account)).not.toContain("argon2-stored-hash");
  });
});
