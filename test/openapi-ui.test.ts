import { Lyn } from "#lyn/index";
import { LynConfigError } from "#lyn/config-error";
import { describe, expect, it } from "bun:test";
import { withEnv } from "test/auth-helpers";
import { TEST_LYN_CONFIG } from "test/constantsTest";
import { createTestClient } from "testing/utilsTest";
import z from "zod";

const INFO = { title: "Shop", version: "1.0.0" };
const DEFAULT_CSP = "default-src 'none'; frame-ancestors 'none'";
const PINNED_SCALAR = /^https:\/\/cdn\.jsdelivr\.net\/npm\/@scalar\/api-reference@\d+\.\d+\.\d+\/dist\/browser\/standalone\.js$/;

const createShop = (openapi: { path?: string; ui?: string; info: typeof INFO } = { info: INFO, ui: "/docs" }) =>
  new Lyn({ ...TEST_LYN_CONFIG, openapi }).get("/products/:id", ({ params }) => ({ id: params.id }), {
    params: z.object({ id: z.number() }),
  });

const pageOf = async (app: { handle: (request: Request) => Promise<Response> }, path = "/docs") => {
  const response = await createTestClient(app).get(path);
  return { response, html: await response.clone().text() };
};

const scriptTags = (html: string) => [...html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/g)];
const attribute = (attributes: string, name: string) =>
  attributes.match(new RegExp(`\\b${name}="([^"]*)"`))?.[1];

const cspDirectives = (header: string | null) =>
  Object.fromEntries(
    (header ?? "")
      .split(";")
      .map((directive) => directive.trim().split(/\s+/))
      .filter(([name]) => name)
      .map(([name, ...sources]) => [name, sources])
  ) as Record<string, string[]>;

const sha256 = (text: string) => `'sha256-${new Bun.CryptoHasher("sha256").update(text).digest("base64")}'`;

describe("OpenAPI documentation page", () => {
  it("[OPENAPI/AC-13] serves an HTML page loading a pinned Scalar with integrity", async () => {
    const { response, html } = await pageOf(createShop());

    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("text/html; charset=utf-8");
    const external = scriptTags(html).filter(([, attributes = ""]) => attribute(attributes, "src"));
    expect(external).toHaveLength(1);
    const [, attributes = ""] = external[0]!;
    expect(attribute(attributes, "src")).toMatch(PINNED_SCALAR);
    expect(attribute(attributes, "integrity")).toMatch(/^sha384-[A-Za-z0-9+/]{64}$/);
    expect(attribute(attributes, "crossorigin")).toBe("anonymous");
    expect(html).toContain('"/openapi.json"');
  });

  it("[OPENAPI/AC-14] gives the page its own CSP and leaves the other routes on the default one", async () => {
    const app = createShop();
    const { response, html } = await pageOf(app);
    const csp = cspDirectives(response.headers.get("content-security-policy"));
    const inline = scriptTags(html).filter(([, attributes = ""]) => !attribute(attributes, "src"));
    const [, attributes = ""] = scriptTags(html).find(([, tag = ""]) => attribute(tag, "src"))!;

    expect(inline).toHaveLength(1);
    expect(csp["script-src"]?.sort()).toEqual([attribute(attributes, "src")!, sha256(inline[0]![2] ?? "")].sort());
    expect(csp["script-src"]).not.toContain("'unsafe-inline'");
    expect(Object.values(csp).flat()).not.toContain("'unsafe-eval'");
    expect(csp["connect-src"]).toEqual(["'self'"]);
    expect(csp["frame-ancestors"]).toEqual(["'none'"]);
    expect(csp["default-src"]).toEqual(["'none'"]);

    const other = await createTestClient(app).get("/products/1");
    expect(other.headers.get("content-security-policy")).toBe(DEFAULT_CSP);
  });

  it("[OPENAPI/AC-15] serves no page without the ui option", async () => {
    const { response } = await pageOf(createShop({ info: INFO }));

    expect(response.status).toBe(404);
    expect(JSON.parse(await response.text())).toMatchObject({ code: "NOT_FOUND" });
  });

  it("[OPENAPI/AC-16] reserves the page path and refuses the document path", () => {
    expect(() => createShop().get("/docs", () => "mine")).toThrow("is reserved");
    expect(() => createShop({ info: INFO, path: "/spec.json", ui: "/spec.json" })).toThrow(LynConfigError);
  });

  it("[OPENAPI/AC-17] leaves the page out of the document", async () => {
    const response = await createTestClient(createShop()).get("/openapi.json");
    const document = (await response.json()) as { paths: Record<string, unknown> };

    expect(Object.keys(document.paths)).toEqual(["/products/{id}"]);
  });

  it("[OPENAPI/AC-18] points the page to a custom document path", async () => {
    const { html } = await pageOf(createShop({ info: INFO, path: "/spec.json", ui: "/reference" }), "/reference");

    expect(html).toContain('"/spec.json"');
    expect(html).not.toContain("/openapi.json");
  });

  it("[OPENAPI/AC-19] serves the page with a strict NODE_ENV", async () => {
    const app = withEnv({ NODE_ENV: "production" }, () => createShop());
    const { response } = await pageOf(app);

    expect(response.status).toBe(200);
    expect(response.headers.get("strict-transport-security")).not.toBeNull();
    expect(response.headers.get("content-security-policy")).not.toBe(DEFAULT_CSP);
  });
});
