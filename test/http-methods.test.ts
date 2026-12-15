import { describe, expect, it } from "bun:test";
import { Lyn, z } from "#lyn/index";
import { TEST_LYN_CONFIG } from "test/constantsTest";
import { createTestClient } from "testing/utilsTest";

const createApp = () => {
  const handled: string[] = [];
  const app = new Lyn({ ...TEST_LYN_CONFIG, openapi: { info: { title: "Items", version: "1.0.0" } } })
    .get(
      "/items",
      ({ query, set }) => {
        handled.push("get");
        set.headers.set("x-total", "1");
        return [{ id: 1, page: query.page }];
      },
      { query: z.object({ page: z.number().default(1) }) }
    )
    .post("/items", ({ body }) => body, { body: z.object({ name: z.string() }) })
    .patch(
      "/items/:id",
      ({ params, body }) => {
        params.id satisfies number;
        body.name satisfies string | undefined;
        return { id: params.id, ...body };
      },
      { params: z.object({ id: z.number() }), body: z.object({ name: z.string().optional() }) }
    )
    .post("/only-post", () => "x");
  return { app, handled };
};

describe("HTTP methods", () => {
  it("[HTTP-METHODS/AC-1] answers HEAD on a GET route like GET without a body", async () => {
    const { app, handled } = createApp();
    const { send } = createTestClient(app);

    const head = await send("HEAD", "/items?page=2");
    expect(head.status).toBe(200);
    expect(head.headers.get("content-type")).toMatch(/^application\/json/);
    expect(head.headers.get("x-total")).toBe("1");
    expect(await head.text()).toBe("");
    expect(handled).toEqual(["get"]);

    expect((await send("HEAD", "/items?page=x")).status).toBe(400);
  });

  it("[HTTP-METHODS/AC-2] lists HEAD after GET and OPTIONS last in Allow", async () => {
    const { send } = createTestClient(createApp().app);

    expect((await send("OPTIONS", "/items")).headers.get("allow")).toBe("GET, HEAD, POST, OPTIONS");
    const notAllowed = await send("DELETE", "/items");
    expect(notAllowed.status).toBe(405);
    expect(notAllowed.headers.get("allow")).toBe("GET, HEAD, POST, OPTIONS");
  });

  it("[HTTP-METHODS/AC-3] registers typed PATCH routes with a 200 default", async () => {
    const { send } = createTestClient(createApp().app);

    const response = await send("PATCH", "/items/7", { name: "lamp" });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ id: 7, name: "lamp" });
    expect((await send("PATCH", "/items/x", {})).status).toBe(400);
  });

  it("[HTTP-METHODS/AC-4] documents PATCH and no HEAD in OpenAPI", async () => {
    const { send } = createTestClient(createApp().app);
    const document = (await (await send("GET", "/openapi.json")).json()) as {
      paths: Record<string, Record<string, unknown>>;
    };

    expect(Object.keys(document.paths["/items/{id}"] ?? {})).toEqual(["patch"]);
    expect(Object.keys(document.paths["/items"] ?? {})).toEqual(["get", "post"]);
  });

  it("[HTTP-METHODS/AC-5] answers 405 to HEAD on a path without GET", async () => {
    const { send } = createTestClient(createApp().app);

    const response = await send("HEAD", "/only-post");
    expect(response.status).toBe(405);
    expect(response.headers.get("allow")).toBe("POST, OPTIONS");
  });
});

describe("HEAD through the request pipeline", () => {
  it("[HTTP-METHODS/AC-8] keeps CORS headers, counts in the rate limit and drops error bodies", async () => {
    const origin = "https://app.example.com";
    const app = new Lyn({ ...TEST_LYN_CONFIG, cors: { origin: [origin] }, rateLimit: { max: 1, key: () => "client" } })
      .get("/items", () => [{ id: 1 }], { query: z.object({ page: z.number().optional() }) });
    const head = (path: string) => app.handle(new Request(`http://localhost${path}`, { method: "HEAD", headers: { origin } }));

    const first = await head("/items");
    expect(first.status).toBe(200);
    expect(first.headers.get("access-control-allow-origin")).toBe(origin);

    const limited = await head("/items");
    expect(limited.status).toBe(429);
    expect(await limited.text()).toBe("");
  });

  it("[HTTP-METHODS/AC-8] drops the body of a validation error on HEAD", async () => {
    const app = new Lyn(TEST_LYN_CONFIG).get("/items", () => [], { query: z.object({ page: z.number() }) });

    const response = await app.handle(new Request("http://localhost/items?page=x", { method: "HEAD" }));
    expect(response.status).toBe(400);
    expect(response.headers.get("content-type")).toMatch(/^application\/json/);
    expect(await response.text()).toBe("");
  });
});

it("[HTTP-METHODS/AC-9] answers a 204 without a body or Content-Type", async () => {
  const app = new Lyn(TEST_LYN_CONFIG).delete("/items/:id", () => ({ deleted: true }));

  const response = await app.handle(new Request("http://localhost/items/1", { method: "DELETE" }));
  expect(response.status).toBe(204);
  expect(response.headers.get("content-type")).toBeNull();
  expect(await response.text()).toBe("");
});
