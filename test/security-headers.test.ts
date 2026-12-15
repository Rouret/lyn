import { Lyn } from "#lyn/index";
import { describe, expect, it } from "bun:test";
import { withEnv } from "test/auth-helpers";
import { TEST_LYN_CONFIG } from "test/constantsTest";
import { createTestClient } from "testing/utilsTest";
import z from "zod";

const SECURITY_HEADERS = {
  "referrer-policy": "no-referrer",
  "x-frame-options": "DENY",
  "content-security-policy": "default-src 'none'; frame-ancestors 'none'",
};
const HSTS = "max-age=31536000; includeSubDomains";
const HANDLER_CSP = "default-src 'self'";

const createApp = () =>
  new Lyn({ ...TEST_LYN_CONFIG, cors: { origin: ["https://app.example.com"] } })
    .get("/users", () => [{ name: "Ada" }])
    .post("/users", ({ body }) => body, { body: z.object({ name: z.string() }) })
    .get("/boom", () => {
      throw new Error("boom");
    })
    .get("/own-csp", ({ set }) => {
      set.headers.set("Content-Security-Policy", HANDLER_CSP);
      return { ok: true };
    })
    .get("/own-response", () =>
      new Response("<p>hi</p>", { headers: { "Content-Security-Policy": HANDLER_CSP } })
    );

const securityHeadersOf = (response: Response) =>
  Object.fromEntries(
    Object.keys(SECURITY_HEADERS).map((name) => [name, response.headers.get(name)])
  );

describe("security headers", () => {
  it("[SEC-HEADERS/AC-1] adds the default security headers to a successful response", async () => {
    const response = await createTestClient(createApp()).get("/users");

    expect(response.status).toBe(200);
    expect(securityHeadersOf(response)).toEqual(SECURITY_HEADERS);
  });

  it("[SEC-HEADERS/AC-2] adds them to 404, 405, 400 VALIDATION and 500 responses", async () => {
    const client = createTestClient(createApp());
    const responses = await Promise.all([
      client.get("/missing"),
      client.put("/users", { name: "Ada" }),
      client.post("/users", { name: 42 }),
      client.get("/boom"),
    ]);

    expect(responses.map((response) => response.status)).toEqual([404, 405, 400, 500]);
    expect(await responses[2]!.clone().json()).toMatchObject({ code: "VALIDATION" });
    for (const response of responses) expect(securityHeadersOf(response)).toEqual(SECURITY_HEADERS);
  });

  it("[SEC-HEADERS/AC-3] keeps a Content-Security-Policy set by the handler", async () => {
    const client = createTestClient(createApp());

    for (const path of ["/own-csp", "/own-response"]) {
      const response = await client.get(path);
      expect(securityHeadersOf(response)).toEqual({
        ...SECURITY_HEADERS,
        "content-security-policy": HANDLER_CSP,
      });
    }
  });

  it("[SEC-HEADERS/AC-4] sends HSTS only outside development", async () => {
    const productionApp = withEnv({ NODE_ENV: "production" }, createApp);
    const production = await createTestClient(productionApp).get("/users");
    expect(production.headers.get("strict-transport-security")).toBe(HSTS);

    for (const nodeEnv of ["development", "test", "lyn-test"]) {
      const app = withEnv({ NODE_ENV: nodeEnv }, createApp);
      const response = await createTestClient(app).get("/users");
      expect(response.headers.get("strict-transport-security")).toBeNull();
    }
  });

  it("[SEC-HEADERS/AC-5] leaves the CORS preflight headers unchanged", async () => {
    const response = await createApp().handle(
      new Request("http://lyn.test/users", {
        method: "OPTIONS",
        headers: {
          Origin: "https://app.example.com",
          "Access-Control-Request-Method": "POST",
          "Access-Control-Request-Headers": "content-type",
        },
      })
    );

    expect(response.status).toBe(204);
    expect(response.headers.get("access-control-allow-origin")).toBe("https://app.example.com");
    expect(response.headers.get("access-control-allow-methods")).toContain("POST");
    expect(response.headers.get("access-control-allow-headers")).toBe("content-type");
    expect(response.headers.get("vary")).toBe("Origin");
  });

  it("adds the security headers to the CORS preflight response", async () => {
    const response = await createApp().handle(
      new Request("http://lyn.test/users", {
        method: "OPTIONS",
        headers: { Origin: "https://app.example.com", "Access-Control-Request-Method": "POST" },
      })
    );

    expect(response.status).toBe(204);
    expect(securityHeadersOf(response)).toEqual(SECURITY_HEADERS);
  });
});
