import { Lyn } from "#lyn/index";
import { describe, expect, it } from "bun:test";
import { TEST_LYN_CONFIG } from "test/constantsTest";
import { createTestClient } from "testing/utilsTest";
import z from "zod";

const lynError = (status: number, code: string, message: string) =>
  Object.assign(new Error(message), { isLynError: true, code, status });

const ORIGIN = "https://app.example.com";

describe("middleware", () => {
  it("[MIDDLEWARE/AC-1] merges the returned object into the context of the routes declared after it", async () => {
    let middlewareCalls = 0;
    const app = new Lyn(TEST_LYN_CONFIG)
      .get("/before", (context) => {
        // @ts-expect-error a route declared before use() does not see the middleware fields
        context.tenant;
        return "before";
      })
      .use(({ request }) => {
        middlewareCalls++;
        return { tenant: request.headers.get("x-tenant") ?? "public" };
      })
      .get("/after", ({ tenant }) => {
        tenant satisfies string;
        return { tenant };
      });
    const client = createTestClient(app);

    const before = await client.get("/before");
    expect(before.status).toBe(200);
    expect(middlewareCalls).toBe(0);

    const after = await app.handle(new Request("http://lyn.test/after", { headers: { "x-tenant": "acme" } }));
    expect(after.status).toBe(200);
    expect(await after.json()).toEqual({ tenant: "acme" });
    expect(middlewareCalls).toBe(1);
  });

  it("[MIDDLEWARE/AC-1] adds nothing when the middleware returns undefined", async () => {
    let seen = false;
    const app = new Lyn(TEST_LYN_CONFIG)
      .use(() => {
        seen = true;
        return undefined;
      })
      .get("/", (context) => ({ hasTenant: Object.keys(context).includes("tenant") }));

    const response = await createTestClient(app).get("/");

    expect(seen).toBe(true);
    expect(await response.json()).toEqual({ hasTenant: false });
  });

  it("[MIDDLEWARE/AC-1] returns the app so routes and middlewares chain", () => {
    const app = new Lyn(TEST_LYN_CONFIG);
    const chained = app.use(() => undefined);

    expect(chained).toBe(app);
  });

  it("[MIDDLEWARE/AC-2] runs middlewares in use() order, awaited, each seeing the fields of the earlier ones", async () => {
    const order: string[] = [];
    const app = new Lyn(TEST_LYN_CONFIG)
      .use(async () => {
        await Bun.sleep(5);
        order.push("first");
        return { tenant: "acme" };
      })
      .use(({ tenant }) => {
        tenant satisfies string;
        order.push("second");
        return { plan: tenant === "acme" ? "pro" : "free" };
      })
      .get("/", ({ tenant, plan }) => {
        order.push("handler");
        return { tenant, plan };
      });

    const response = await createTestClient(app).get("/");

    expect(await response.json()).toEqual({ tenant: "acme", plan: "pro" });
    expect(order).toEqual(["first", "second", "handler"]);
  });

  it("[MIDDLEWARE/AC-3] receives request, set, ip and signal", async () => {
    const app = new Lyn(TEST_LYN_CONFIG)
      .use(({ request, set, ip, signal }) => {
        set satisfies { status: number };
        signal satisfies AbortSignal;
        return { path: new URL(request.url).pathname, ip: ip ?? "none", aborted: signal.aborted };
      })
      .get("/who", ({ path, ip, aborted }) => ({ path, ip, aborted }));

    const response = await app.handle(new Request("http://lyn.test/who"), { ip: "203.0.113.7" });

    expect(await response.json()).toEqual({ path: "/who", ip: "203.0.113.7", aborted: false });
  });

  it("[MIDDLEWARE/AC-4] answers with a returned Response and skips later middlewares, validation and the handler", async () => {
    let laterCalls = 0;
    let handlerCalls = 0;
    const app = new Lyn({
      ...TEST_LYN_CONFIG,
      cors: { origin: [ORIGIN] },
    })
      .use(({ request }) =>
        request.headers.get("x-tenant") ? undefined : new Response("tenant required", { status: 400 })
      )
      .use(() => {
        laterCalls++;
        return undefined;
      })
      .post(
        "/items",
        () => {
          handlerCalls++;
          return "created";
        },
        { body: z.object({ name: z.string() }) }
      );

    const response = await app.handle(
      new Request("http://lyn.test/items", { method: "POST", headers: { origin: ORIGIN } })
    );

    expect(response.status).toBe(400);
    expect(await response.text()).toBe("tenant required");
    expect(response.headers.get("x-request-id")).toBeTruthy();
    expect(response.headers.get("x-content-type-options")).toBe("nosniff");
    expect(response.headers.get("access-control-allow-origin")).toBe(ORIGIN);
    expect(laterCalls).toBe(0);
    expect(handlerCalls).toBe(0);
  });

  it("[MIDDLEWARE/AC-5] answers a thrown LynError with the usual JSON error", async () => {
    const app = new Lyn(TEST_LYN_CONFIG)
      .use(() => {
        throw lynError(403, "FORBIDDEN", "Tenant suspended");
      })
      .get("/", () => "unreachable");

    const response = await createTestClient(app).get("/");

    expect(response.status).toBe(403);
    expect(await response.json()).toMatchObject({ code: "FORBIDDEN", message: "Tenant suspended" });
  });

  it("[MIDDLEWARE/AC-5] answers the generic 500 for any other throw, without leaking it", async () => {
    const app = new Lyn(TEST_LYN_CONFIG)
      .use(async () => {
        throw new Error("secret connection string");
      })
      .get("/", () => "unreachable");

    const response = await createTestClient(app).get("/");
    const body = await response.text();

    expect(response.status).toBe(500);
    expect(body).toContain("INTERNAL_SERVER_ERROR");
    expect(body).not.toContain("secret");
  });

  it("[MIDDLEWARE/AC-6] does not run on a 404, a 405 or an OPTIONS answer", async () => {
    let calls = 0;
    const app = new Lyn(TEST_LYN_CONFIG)
      .use(() => {
        calls++;
        return undefined;
      })
      .get("/items", () => "ok");
    const client = createTestClient(app);

    expect((await client.get("/missing")).status).toBe(404);
    expect((await client.delete("/items")).status).toBe(405);
    expect((await client.send("OPTIONS", "/items")).status).toBe(204);
    expect(calls).toBe(0);
  });

  it("[MIDDLEWARE/AC-6] does not run on a request refused by the rate limit", async () => {
    let calls = 0;
    const app = new Lyn({ ...TEST_LYN_CONFIG, rateLimit: { max: 1 } })
      .use(() => {
        calls++;
        return undefined;
      })
      .get("/", () => "ok");
    const ip = { ip: "198.51.100.9" };

    expect((await app.handle(new Request("http://lyn.test/"), ip)).status).toBe(200);
    expect((await app.handle(new Request("http://lyn.test/"), ip)).status).toBe(429);
    expect(calls).toBe(1);
  });

  it("[MIDDLEWARE/AC-6] runs before body, params and query validation", async () => {
    let calls = 0;
    const app = new Lyn(TEST_LYN_CONFIG)
      .use(() => {
        calls++;
        return undefined;
      })
      .post("/items/:id", () => "ok", {
        params: z.object({ id: z.number() }),
        query: z.object({ page: z.number() }),
        body: z.object({ name: z.string() }),
      });
    const client = createTestClient(app);

    const response = await client.post("/items/abc?page=x", { name: 1 });

    expect(response.status).toBe(400);
    expect(calls).toBe(1);
  });

  it("[MIDDLEWARE/AC-6] a middleware short-circuit wins over invalid input", async () => {
    const app = new Lyn(TEST_LYN_CONFIG)
      .use(() => new Response(null, { status: 401 }))
      .post("/items", () => "ok", { body: z.object({ name: z.string() }) });

    const response = await createTestClient(app).post("/items", { name: 1 });

    expect(response.status).toBe(401);
  });

  it("[MIDDLEWARE/AC-7] keeps set.status and set.headers written by a middleware", async () => {
    const app = new Lyn(TEST_LYN_CONFIG)
      .use(({ set }) => {
        set.status = 202;
        set.headers.set("x-tenant", "acme");
        return undefined;
      })
      .get("/", () => ({ ok: true }));

    const response = await createTestClient(app).get("/");

    expect(response.status).toBe(202);
    expect(response.headers.get("x-tenant")).toBe("acme");
    expect(await response.json()).toEqual({ ok: true });
  });
});
