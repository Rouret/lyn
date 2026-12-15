import { Lyn, z } from "@rouret/lyn";
import { describe, expect, it } from "bun:test";
import { TEST_LYN_CONFIG } from "test/constantsTest";
import { createTestClient } from "testing/utilsTest";

const JSON_TYPE = /^application\/json/;

const app = new Lyn(TEST_LYN_CONFIG)
  .get("/items", () => [{ id: 1 }])
  .get("/health", () => "ok")
  .post("/items", ({ body }) => body, { body: z.object({ name: z.string() }) })
  .put("/items/:id", ({ params }) => ({ id: params.id }), { params: z.object({ id: z.number() }) })
  .delete("/items/:id", () => undefined)
  .delete("/legacy/:id", () => ({ deleted: true }));

const { send } = createTestClient(app);

type Expectation = {
  method: string;
  path: string;
  body?: unknown;
  status: number;
  contentType: RegExp | null;
  allow?: string;
  emptyBody?: boolean;
  code?: string;
};

const CASES: [string, Expectation][] = [
  ["GET answers 200 with JSON", { method: "GET", path: "/items", status: 200, contentType: JSON_TYPE }],
  [
    "GET returning a string answers text/plain",
    { method: "GET", path: "/health", status: 200, contentType: /^text\/plain; charset=utf-8$/ },
  ],
  [
    "POST answers 201",
    { method: "POST", path: "/items", body: { name: "a" }, status: 201, contentType: JSON_TYPE },
  ],
  ["PUT answers 200", { method: "PUT", path: "/items/1", status: 200, contentType: JSON_TYPE }],
  [
    "DELETE answers 204 without a body or Content-Type",
    { method: "DELETE", path: "/items/1", status: 204, contentType: null, emptyBody: true },
  ],
  [
    "an unknown path answers 404 NOT_FOUND in JSON",
    { method: "GET", path: "/nope", status: 404, contentType: JSON_TYPE, code: "NOT_FOUND" },
  ],
  [
    "a known path with another method answers 405 with Allow",
    { method: "PATCH", path: "/items", status: 405, contentType: JSON_TYPE, allow: "GET, POST", code: "METHOD_NOT_ALLOWED" },
  ],
  [
    "OPTIONS answers 204 with Allow and no body",
    { method: "OPTIONS", path: "/items", status: 204, contentType: null, allow: "GET, POST, OPTIONS", emptyBody: true },
  ],
  [
    "a validation error answers 400 in JSON",
    { method: "POST", path: "/items", body: { name: 1 }, status: 400, contentType: JSON_TYPE, code: "VALIDATION" },
  ],
];

describe("[USAGE/AC-2] HTTP conformance", () => {
  it.each(CASES)("[USAGE/AC-2] %s", async (_, expected) => {
    const response = await send(expected.method, expected.path, expected.body);
    const text = await response.text();

    expect(response.status).toBe(expected.status);
    if (expected.contentType) expect(response.headers.get("content-type")).toMatch(expected.contentType);
    else expect(response.headers.get("content-type")).toBeNull();
    if (expected.allow) expect(response.headers.get("allow")).toBe(expected.allow);
    if (expected.emptyBody) expect(text).toBe("");
    if (expected.code) expect(JSON.parse(text)).toMatchObject({ code: expected.code });
  });

  it("[USAGE/AC-7] answers errors with the same JSON Content-Type as successes", async () => {
    const throwing = new Lyn(TEST_LYN_CONFIG).get("/boom", () => {
      throw new Error("boom");
    });
    const responses = [
      await send("GET", "/items"),
      await send("GET", "/nope"),
      await send("PATCH", "/items"),
      await send("POST", "/items", { name: 1 }),
      await createTestClient(throwing).send("GET", "/boom"),
    ];

    expect(responses.map((response) => response.status)).toEqual([200, 404, 405, 400, 500]);
    expect(responses.map((response) => response.headers.get("content-type"))).toEqual(
      Array(responses.length).fill("application/json")
    );
  });

  it.failing("[USAGE/AC-3] LYN-22: HEAD on a GET route answers like GET without a body", async () => {
    const response = await send("HEAD", "/items");

    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toMatch(JSON_TYPE);
    expect(await response.text()).toBe("");
  });

  it.failing("[USAGE/AC-3] LYN-22: lists HEAD in Allow next to GET", async () => {
    const response = await send("OPTIONS", "/items");

    expect(response.headers.get("allow")).toContain("HEAD");
  });

  it.failing("[USAGE/AC-3] LYN-22: registers PATCH routes with app.patch", async () => {
    const patchApp = new Lyn(TEST_LYN_CONFIG);
    // @ts-expect-error LYN-22: there is no PATCH builder yet
    patchApp.patch("/items/:id", () => ({ patched: true }));

    const response = await createTestClient(patchApp).send("PATCH", "/items/1");

    expect(response.status).toBe(200);
  });

  it.failing("[USAGE/AC-3] LYN-24: a 204 drops the body a DELETE handler returned", async () => {
    const response = await send("DELETE", "/legacy/1");

    expect(await response.text()).toBe("");
  });
});
