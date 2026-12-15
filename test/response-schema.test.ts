import { Lyn } from "#lyn/index";
import { internalLogger } from "#lyn/logger";
import { describe, expect, it, spyOn } from "bun:test";
import pino from "pino";
import { TEST_LYN_CONFIG } from "test/constantsTest";
import { createTestClient } from "testing/utilsTest";
import z from "zod";

const user = z.object({ id: z.string(), email: z.email() });
const row = { id: "u1", email: "ada@example.com", passwordHash: "argon2-hash-value" };

const captureLogs = async (run: () => Promise<unknown>) => {
  const lines: Record<string, unknown>[] = [];
  const isLevelEnabled = spyOn(internalLogger, "isLevelEnabled").mockReturnValue(true);
  const child = spyOn(internalLogger, "child").mockReturnValue(
    pino({ level: "info" }, { write: (line: string) => lines.push(JSON.parse(line)) })
  );
  try {
    await run();
  } finally {
    isLevelEnabled.mockRestore();
    child.mockRestore();
  }
  return lines;
};

describe("response schema", () => {
  it("[RESPONSE-SCHEMA/AC-2] strips the keys the response schema does not declare", async () => {
    const app = new Lyn(TEST_LYN_CONFIG).get("/users/:id", () => row, { response: user });

    const response = await createTestClient(app).get("/users/u1");

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ id: "u1", email: "ada@example.com" });
  });

  it("[RESPONSE-SCHEMA/AC-2] parses the awaited value of an async handler into the schema output", async () => {
    const app = new Lyn(TEST_LYN_CONFIG).get(
      "/stamp",
      async () => ({ at: new Date("2026-01-02T03:04:05.000Z"), secret: "x" }),
      { response: z.object({ at: z.date().transform((date) => date.getTime()) }) }
    );

    const response = await createTestClient(app).get("/stamp");

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ at: Date.UTC(2026, 0, 2, 3, 4, 5) });
  });

  it("[RESPONSE-SCHEMA/AC-3] answers a generic 500 when the value does not match", async () => {
    const app = new Lyn(TEST_LYN_CONFIG).get(
      "/users/:id",
      () => ({ id: "u1", email: "not-an-email-value" }) as z.input<typeof user>,
      { response: user }
    );

    const response = await createTestClient(app).get("/users/u1");

    expect(response.status).toBe(500);
    const body = (await response.json()) as { code: string; cause?: unknown };
    expect(body.code).toBe("INTERNAL_SERVER_ERROR");
    expect(body.cause).toBeUndefined();
    expect(JSON.stringify(body)).not.toContain("email");
  });

  it("[RESPONSE-SCHEMA/AC-3] logs the failing paths at error, never the values", async () => {
    const app = new Lyn(TEST_LYN_CONFIG).get(
      "/users/:id",
      () => ({ id: "u1", email: "not-an-email-value" }) as z.input<typeof user>,
      { response: user }
    );

    const lines = await captureLogs(() => app.handle(new Request("http://localhost/users/u1")));

    const errors = lines.filter((line) => line.level === 50);
    const mismatches = errors.filter((line) => JSON.stringify(line).includes('"email"'));
    expect(mismatches).toHaveLength(1);
    expect(JSON.stringify(lines)).not.toContain("not-an-email-value");
  });

  it("[RESPONSE-SCHEMA/AC-4] lets a returned Response through untouched", async () => {
    const app = new Lyn(TEST_LYN_CONFIG).get(
      "/raw",
      () => new Response("raw", { status: 202, headers: { "X-Raw": "yes" } }),
      { response: user }
    );

    const response = await createTestClient(app).get("/raw");

    expect(response.status).toBe(202);
    expect(response.headers.get("X-Raw")).toBe("yes");
    expect(await response.text()).toBe("raw");
  });

  it("[RESPONSE-SCHEMA/AC-5] keeps set.status and set.headers on a validated response", async () => {
    const app = new Lyn(TEST_LYN_CONFIG).post(
      "/users",
      ({ set }) => {
        set.status = 202;
        set.headers.set("X-Queued", "true");
        return row;
      },
      { response: user }
    );

    const response = await createTestClient(app).post("/users");

    expect(response.status).toBe(202);
    expect(response.headers.get("X-Queued")).toBe("true");
    expect(await response.json()).toEqual({ id: "u1", email: "ada@example.com" });
  });

  it("[RESPONSE-SCHEMA/AC-6] documents the response schema on the default success status", async () => {
    const app = new Lyn({ ...TEST_LYN_CONFIG, openapi: { info: { title: "Users", version: "1.0.0" } } })
      .get("/users/:id", () => row, { response: user })
      .post("/users", () => row, { response: user })
      .get("/health", () => "ok");

    const response = await createTestClient(app).get("/openapi.json");
    const document = (await response.json()) as {
      paths: Record<string, Record<string, { responses: Record<string, { content?: Record<string, { schema: unknown }> }> }>>;
    };

    const schemaOf = (path: string, method: string, status: string) =>
      document.paths[path]?.[method]?.responses[status]?.content?.["application/json"]?.schema;
    expect(schemaOf("/users/{id}", "get", "200")).toMatchObject({
      type: "object",
      properties: { id: { type: "string" }, email: { type: "string", format: "email" } },
      required: ["id", "email"],
    });
    expect(schemaOf("/users", "post", "201")).toMatchObject({ type: "object" });
    expect(document.paths["/health"]?.get?.responses["200"]?.content).toBeUndefined();
  });
});
