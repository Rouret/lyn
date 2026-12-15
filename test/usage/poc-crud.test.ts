import * as lyn from "@rouret/lyn";
import { Lyn, z } from "@rouret/lyn";
import { eq, pgTable, text, timestamp, uuid, boolean } from "@rouret/lyn/db";
import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { SQL } from "bun";
import { createTables, dropTables, TEST_DATABASE_URL } from "test/auth-helpers";
import { TEST_LYN_CONFIG } from "test/constantsTest";
import { createTestClient } from "testing/utilsTest";

const todos = pgTable("usage_todos", {
  id: uuid().primaryKey().defaultRandom(),
  title: text().notNull(),
  done: boolean().notNull().default(false),
  createdAt: timestamp().notNull().defaultNow(),
});
const schema = { todos };

const todoInput = z.object({ title: z.string().min(1), done: z.boolean().optional() });
const todoId = z.object({ id: z.string() });

const notFound = () =>
  Object.assign(new Error("Todo not found"), { isLynError: true, code: "NOT_FOUND", status: 404 });

const toTodo = (row: typeof todos.$inferSelect) => ({ id: row.id, title: row.title, done: row.done });

const createApp = () =>
  new Lyn({ ...TEST_LYN_CONFIG, database: { schema, url: TEST_DATABASE_URL! } })
    .get(
      "/todos",
      async ({ db, query }) => {
        const where = query.done === undefined ? undefined : eq(todos.done, query.done);
        return (await db.query.todos.findMany({ where })).map(toTodo);
      },
      { query: z.object({ done: z.boolean().optional() }) }
    )
    .get(
      "/todos/:id",
      async ({ db, params }) => {
        const todo = await db.query.todos.findFirst({ where: eq(todos.id, params.id) });
        if (!todo) throw notFound();
        return toTodo(todo);
      },
      { params: todoId }
    )
    .post(
      "/todos",
      async ({ db, body }) => {
        const [todo] = await db.insert(todos).values(body).returning();
        return toTodo(todo!);
      },
      { body: todoInput }
    )
    .put(
      "/todos/:id",
      async ({ db, params, body }) => {
        const [todo] = await db.update(todos).set(body).where(eq(todos.id, params.id)).returning();
        if (!todo) throw notFound();
        return toTodo(todo);
      },
      { params: todoId, body: todoInput }
    )
    .delete(
      "/todos/:id",
      async ({ db, params }) => {
        await db.delete(todos).where(eq(todos.id, params.id));
      },
      { params: todoId }
    );

describe.skipIf(!TEST_DATABASE_URL)("[USAGE/AC-1] POC CRUD profile (Postgres)", () => {
  const sql = new SQL(TEST_DATABASE_URL ?? "");
  let app: ReturnType<typeof createApp>;
  let client: ReturnType<typeof createTestClient>;

  beforeAll(async () => {
    await createTables(sql, schema);
    app = createApp();
    client = createTestClient(app);
  });

  afterAll(async () => {
    await app.stop();
    await dropTables(sql, schema);
    await sql.close();
  });

  it("[USAGE/AC-1] creates, reads, updates, lists and deletes a row", async () => {
    const created = await client.post("/todos", { title: "Ship the POC" });
    expect(created.status).toBe(201);
    const todo = (await created.json()) as { id: string; title: string; done: boolean };
    expect(todo).toMatchObject({ title: "Ship the POC", done: false });

    expect(await (await client.get(`/todos/${todo.id}`)).json()).toEqual(todo);

    const updated = await client.put(`/todos/${todo.id}`, { title: "Ship it", done: true });
    expect(updated.status).toBe(200);
    expect(await updated.json()).toEqual({ id: todo.id, title: "Ship it", done: true });

    expect(await (await client.get("/todos")).json()).toContainEqual({ id: todo.id, title: "Ship it", done: true });
    expect(await (await client.get("/todos?done=false")).json()).not.toContainEqual(
      expect.objectContaining({ id: todo.id })
    );

    const deleted = await client.delete(`/todos/${todo.id}`);
    expect(deleted.status).toBe(204);
    expect(await deleted.text()).toBe("");
    expect((await client.get(`/todos/${todo.id}`)).status).toBe(404);
  });

  it("[USAGE/AC-1] answers 400 VALIDATION for an invalid body", async () => {
    const response = await client.post("/todos", { title: "" });

    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({ code: "VALIDATION" });
  });

  it("[USAGE/AC-1] maps a malformed uuid sent to Postgres to 400 VALIDATION", async () => {
    const response = await client.get("/todos/not-a-uuid");

    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({ code: "VALIDATION" });
  });

  it("[USAGE/AC-1] answers the user's own 404 for a missing row", async () => {
    const response = await client.put(`/todos/${crypto.randomUUID()}`, { title: "Ghost" });

    expect(response.status).toBe(404);
    expect(await response.json()).toEqual({ code: "NOT_FOUND", message: "Todo not found" });
  });
});

describe("[USAGE/AC-3] POC CRUD known gaps", () => {
  it.failing("[USAGE/AC-3] LYN-20: exposes ctx.params on a route without a params schema", async () => {
    const app = new Lyn(TEST_LYN_CONFIG).get(
      "/todos/:id",
      // @ts-expect-error LYN-20: ctx.params only exists with a params schema
      ({ params }) => ({ id: params.id })
    );

    expect(await (await createTestClient(app).get("/todos/42")).json()).toEqual({ id: "42" });
  });

  it.failing("[USAGE/AC-3] LYN-21: exports LynError from @rouret/lyn", () => {
    // @ts-expect-error LYN-21: LynError is not exported yet
    const { LynError } = lyn;

    expect(LynError).toBeFunction();
  });
});
