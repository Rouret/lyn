import { Lyn, z } from "@rouret/lyn";
import { describe, expect, it } from "bun:test";
import { TEST_LYN_CONFIG } from "test/constantsTest";

const FRONTEND = "https://app.example.com";
const MAX_REQUESTS = 3;

const createApp = () =>
  new Lyn({
    ...TEST_LYN_CONFIG,
    cors: { origin: [FRONTEND], exposedHeaders: ["Retry-After"] },
    rateLimit: { max: MAX_REQUESTS, skip: (request) => new URL(request.url).pathname === "/health" },
    openapi: { info: { title: "Weather", version: "1.0.0" } },
  })
    .get("/health", () => "ok")
    .get(
      "/forecasts/:city",
      ({ params, query }) => ({ city: params.city, days: query.days ?? 1 }),
      {
        params: z.object({ city: z.string() }),
        query: z.object({ days: z.number().optional() }),
      }
    )
    .post("/alerts", ({ body }) => ({ city: body.city }), {
      body: z.object({ city: z.string(), threshold: z.number() }),
    });

const request = (path: string, init: RequestInit = {}) =>
  new Request(`http://localhost${path}`, init);

describe("[USAGE/AC-1] public API profile", () => {
  it("[USAGE/AC-1] answers an allowed frontend with CORS headers and a preflight", async () => {
    const app = createApp();

    const simple = await app.handle(request("/forecasts/paris?days=3", { headers: { origin: FRONTEND } }), {
      ip: "203.0.113.1",
    });
    expect(await simple.json()).toEqual({ city: "paris", days: 3 });
    expect(simple.headers.get("access-control-allow-origin")).toBe(FRONTEND);
    expect(simple.headers.get("access-control-expose-headers")).toBe("Retry-After");

    const preflight = await app.handle(
      request("/alerts", {
        method: "OPTIONS",
        headers: { origin: FRONTEND, "access-control-request-method": "POST" },
      }),
      { ip: "203.0.113.2" }
    );
    expect(preflight.status).toBe(204);
    expect(preflight.headers.get("access-control-allow-methods")).toContain("POST");
  });

  it("[USAGE/AC-1] sends no CORS header to an unknown origin", async () => {
    const response = await createApp().handle(
      request("/health", { headers: { origin: "https://evil.example.com" } })
    );

    expect(response.status).toBe(200);
    expect(response.headers.get("access-control-allow-origin")).toBeNull();
  });

  it("[USAGE/AC-1] limits each client IP and skips the health check", async () => {
    const app = createApp();
    const ip = "203.0.113.3";
    for (let sent = 0; sent < MAX_REQUESTS; sent++) {
      expect((await app.handle(request("/forecasts/oslo"), { ip })).status).toBe(200);
    }

    const limited = await app.handle(request("/forecasts/oslo", { headers: { origin: FRONTEND } }), { ip });
    expect(limited.status).toBe(429);
    expect(await limited.json()).toMatchObject({ code: "TOO_MANY_REQUESTS" });
    expect(Number(limited.headers.get("retry-after"))).toBeGreaterThan(0);
    expect(limited.headers.get("access-control-allow-origin")).toBe(FRONTEND);
    expect((await app.handle(request("/health"), { ip })).status).toBe(200);
    expect((await app.handle(request("/forecasts/oslo"), { ip: "203.0.113.4" })).status).toBe(200);
  });

  it("[USAGE/AC-1] serves an OpenAPI document of the declared routes", async () => {
    const response = await createApp().handle(request("/openapi.json"));
    const document = (await response.json()) as {
      openapi: string;
      info: unknown;
      paths: Record<string, Record<string, { parameters?: { name: string; in: string }[]; responses: object }>>;
    };

    expect(response.status).toBe(200);
    expect(document.openapi).toStartWith("3.1");
    expect(document.info).toEqual({ title: "Weather", version: "1.0.0" });
    expect(Object.keys(document.paths).sort()).toEqual(["/alerts", "/forecasts/{city}", "/health"]);
    expect(document.paths["/forecasts/{city}"]?.get?.parameters).toEqual([
      expect.objectContaining({ name: "city", in: "path" }),
      expect.objectContaining({ name: "days", in: "query" }),
    ]);
    expect(document.paths["/alerts"]?.post?.responses).toHaveProperty("201");
    expect(document.paths["/alerts"]?.post?.responses).toHaveProperty("400");
  });

  it("[USAGE/AC-3] LYN-19: reads a z.enum field from the query, refused by the types only", async () => {
    const app = new Lyn(TEST_LYN_CONFIG).get(
      "/cities",
      // @ts-expect-error LYN-19: the schema below is refused, so ctx.query is not typed
      ({ query }) => query,
      // @ts-expect-error LYN-19: query fields are limited to string, number and boolean
      { query: z.object({ sort: z.enum(["name", "size"]) }) }
    );

    expect(await (await app.handle(request("/cities?sort=size"))).json()).toEqual({ sort: "size" });
  });

  it.failing("[USAGE/AC-3] LYN-19: coerces a .default() number from the query", async () => {
    const app = new Lyn(TEST_LYN_CONFIG).get(
      "/cities",
      // @ts-expect-error LYN-19: the schema below is refused, so ctx.query is not typed
      ({ query }) => query,
      // @ts-expect-error LYN-19: .default() is not unwrapped like .optional()
      { query: z.object({ page: z.number().default(1) }) }
    );

    expect(await (await app.handle(request("/cities?page=2"))).json()).toEqual({ page: 2 });
  });

  it.failing("[USAGE/AC-3] LYN-19: reads a single value of a z.array query field as an array", async () => {
    const app = new Lyn(TEST_LYN_CONFIG).get(
      "/cities",
      // @ts-expect-error LYN-19: the schema below is refused, so ctx.query is not typed
      ({ query }) => query,
      // @ts-expect-error LYN-19: repeated query values cannot be read as an array
      { query: z.object({ tags: z.array(z.string()) }) }
    );

    expect(await (await app.handle(request("/cities?tags=coast"))).json()).toEqual({ tags: ["coast"] });
  });
});

describe("[USAGE/AC-3] public API known gaps", () => {
  it.failing("[USAGE/AC-3] LYN-25: falls back to the default of a missing env variable", () => {
    delete Bun.env.LYN_USAGE_PORT;

    const app = new Lyn({
      ...TEST_LYN_CONFIG,
      env: { port: { name: "LYN_USAGE_PORT", type: "number", default: 3000 } },
    });

    expect(app.env).toMatchObject({ port: 3000 });
  });

  it.failing("[USAGE/AC-3] LYN-26: builds the cors option from the typed app.env", async () => {
    Bun.env.LYN_USAGE_ORIGINS = FRONTEND;
    try {
      const app = new Lyn({
        ...TEST_LYN_CONFIG,
        env: { allowedOrigins: { name: "LYN_USAGE_ORIGINS", type: "string" } },
        // @ts-expect-error LYN-26: cors cannot be a function of app.env
        cors: (env: { allowedOrigins: string }) => ({ origin: env.allowedOrigins.split(",") }),
      }).get("/health", () => "ok");

      const response = await app.handle(request("/health", { headers: { origin: FRONTEND } }));

      expect(response.headers.get("access-control-allow-origin")).toBe(FRONTEND);
    } finally {
      delete Bun.env.LYN_USAGE_ORIGINS;
    }
  });
});
