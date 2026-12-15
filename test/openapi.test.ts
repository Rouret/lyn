import { defineAuth } from "#lyn/auth";
import { Lyn } from "#lyn/index";
import { describe, expect, it } from "bun:test";
import { withEnv } from "test/auth-helpers";
import { TEST_LYN_CONFIG } from "test/constantsTest";
import * as authSchema from "test/fixtures/auth-schema";
import { createTestClient } from "testing/utilsTest";
import z from "zod";

const INFO = { title: "Shop", version: "1.0.0" };
const UNREACHABLE_DATABASE_URL = "postgres://lyn:lyn@127.0.0.1:1/lyn";
const AUTH_ENV = {
  BETTER_AUTH_SECRET: "k3dP9vQ2xL7mN4wR8tY1zB6cF5hJ0sAa",
  BETTER_AUTH_URL: "http://localhost:3000",
};

const productBody = z.object({ name: z.string(), price: z.number() });

const createShop = (openapi: { path?: string; info: typeof INFO } | null = { info: INFO }) =>
  new Lyn({ ...TEST_LYN_CONFIG, openapi: openapi ?? undefined })
    .get("/products/:id", ({ params }) => ({ id: params.id }), {
      params: z.object({ id: z.number() }),
    })
    .get("/products", () => [], {
      query: z.object({ page: z.number().optional(), q: z.string() }),
    })
    .post("/products", ({ body }) => body, { body: productBody });

type Parameter = { name: string; in: string; required?: boolean; schema: { type?: string } };
type Operation = {
  parameters?: Parameter[];
  requestBody?: { required?: boolean; content: Record<string, { schema: unknown }> };
  responses: Record<string, unknown>;
};
type Document = {
  openapi: string;
  info: typeof INFO;
  paths: Record<string, Record<string, Operation>>;
};

const specOf = async (app: { handle: (request: Request) => Promise<Response> }, path = "/openapi.json") => {
  const response = await createTestClient(app).get(path);
  expect(response.status).toBe(200);
  return (await response.json()) as Document;
};

const parameter = (operation: Operation | undefined, name: string) =>
  operation?.parameters?.find((candidate) => candidate.name === name);

describe("OpenAPI document", () => {
  it("[OPENAPI/AC-1] documents a path parameter with its configured info", async () => {
    const spec = await specOf(createShop());

    expect(spec.openapi).toBe("3.1.0");
    expect(spec.info).toEqual(INFO);
    const getProduct = spec.paths["/products/{id}"]?.get;
    expect(getProduct).toBeDefined();
    expect(parameter(getProduct, "id")).toMatchObject({
      name: "id",
      in: "path",
      required: true,
      schema: { type: "number" },
    });
  });

  it("[OPENAPI/AC-2] documents query parameters, optional ones as not required", async () => {
    const listProducts = (await specOf(createShop())).paths["/products"]?.get;

    expect(parameter(listProducts, "page")).toMatchObject({ in: "query", schema: { type: "number" } });
    expect(parameter(listProducts, "page")?.required ?? false).toBe(false);
    expect(parameter(listProducts, "q")).toMatchObject({
      in: "query",
      required: true,
      schema: { type: "string" },
    });
  });

  it("[OPENAPI/AC-3] documents a JSON request body and the default success status", async () => {
    const createProduct = (await specOf(createShop())).paths["/products"]?.post;

    expect(createProduct?.requestBody?.required).toBe(true);
    expect(createProduct?.requestBody?.content["application/json"]?.schema).toMatchObject(
      z.toJSONSchema(productBody, { io: "input" }) as object
    );
    const successStatuses = Object.keys(createProduct?.responses ?? {}).filter((status) => status.startsWith("2"));
    expect(successStatuses).toEqual(["201"]);
  });

  it("[OPENAPI/AC-4] serves the document on a custom path and reserves it", async () => {
    const app = createShop({ path: "/docs/spec.json", info: INFO });

    expect((await specOf(app, "/docs/spec.json")).info).toEqual(INFO);
    expect((await createTestClient(app).get("/openapi.json")).status).toBe(404);
    expect(() => app.get("/docs/spec.json", () => "mine")).toThrow("is reserved");
  });

  it("[OPENAPI/AC-5] serves nothing without the openapi option", async () => {
    const response = await createTestClient(createShop(null)).get("/openapi.json");

    expect(response.status).toBe(404);
    expect(await response.json()).toMatchObject({ code: "NOT_FOUND" });
  });

  it("[OPENAPI/AC-6] leaves out its own route and the auth routes", async () => {
    const app = withEnv(AUTH_ENV, () =>
      new Lyn({
        ...TEST_LYN_CONFIG,
        openapi: { info: INFO },
        database: { schema: authSchema, url: UNREACHABLE_DATABASE_URL },
        auth: defineAuth({ emailAndPassword: true }),
      }).get("/me", ({ user }) => user, { auth: true })
    );

    const paths = Object.keys((await specOf(app)).paths);
    expect(paths).toEqual(["/me"]);
  });

  it("documents a body field with a default as optional", async () => {
    const app = new Lyn({ ...TEST_LYN_CONFIG, openapi: { info: INFO } }).post(
      "/notes",
      ({ body }) => body,
      { body: z.object({ text: z.string(), pinned: z.boolean().default(false) }) }
    );

    const schema = (await specOf(app)).paths["/notes"]?.post?.requestBody?.content["application/json"]
      ?.schema as { required?: string[] };
    expect(schema.required).toEqual(["text"]);
  });

  it("turns a wildcard route into a path template with a string parameter", async () => {
    const app = new Lyn({ ...TEST_LYN_CONFIG, openapi: { info: INFO } }).get("/files/*", () => "file");

    const paths = (await specOf(app)).paths;
    expect(Object.keys(paths)).toEqual(["/files/{wildcard}"]);
    expect(parameter(paths["/files/{wildcard}"]?.get, "wildcard")).toMatchObject({
      in: "path",
      required: true,
      schema: { type: "string" },
    });
  });
});
