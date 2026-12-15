import { defineAuth, type AuthConfig } from "#lyn/auth";
import { Lyn } from "#lyn/index";
import { describe, expect, it } from "bun:test";
import { withEnv } from "test/auth-helpers";
import { TEST_LYN_CONFIG } from "test/constantsTest";
import { fullAuthConfig } from "test/fixtures/auth-full";
import * as fullAuthSchema from "test/fixtures/auth-full-schema";
import * as authSchema from "test/fixtures/auth-schema";
import { createTestClient } from "testing/utilsTest";
import z from "zod";

const INFO = { title: "Shop", version: "1.0.0" };
const UNREACHABLE_DATABASE_URL = "postgres://lyn:lyn@127.0.0.1:1/lyn";
const AUTH_ENV = {
  BETTER_AUTH_SECRET: "k3dP9vQ2xL7mN4wR8tY1zB6cF5hJ0sAa",
  BETTER_AUTH_URL: "http://localhost:3000",
};
const LYN_ERROR_REF = { $ref: "#/components/schemas/LynError" };
const SESSION_COOKIE = "lyn.session_token";

type Response = { content?: Record<string, { schema: unknown }> };
type Operation = {
  responses: Record<string, Response>;
  security?: Record<string, string[]>[];
};
type Document = {
  paths: Record<string, Record<string, Operation>>;
  components?: {
    schemas?: Record<string, { type?: string; required?: string[]; properties?: Record<string, unknown> }>;
    securitySchemes?: Record<string, Record<string, unknown>>;
  };
};

const specOf = async (app: { handle: (request: Request) => Promise<globalThis.Response> }) => {
  const response = await createTestClient(app).get("/openapi.json");
  expect(response.status).toBe(200);
  return (await response.json()) as Document;
};

const errorSchemaOf = (operation: Operation | undefined, status: string) =>
  operation?.responses[status]?.content?.["application/json"]?.schema;

const authApp = <const TAuth extends AuthConfig>(auth: TAuth, schema: Record<string, unknown>) =>
  withEnv(AUTH_ENV, () =>
    new Lyn({
      ...TEST_LYN_CONFIG,
      openapi: { info: INFO },
      database: { schema, url: UNREACHABLE_DATABASE_URL },
      auth: defineAuth(auth),
    })
  );

describe("OpenAPI errors and security", () => {
  it("[OPENAPI/AC-8] declares the LynError schema", async () => {
    const spec = await specOf(new Lyn({ ...TEST_LYN_CONFIG, openapi: { info: INFO } }));
    const lynError = spec.components?.schemas?.LynError;

    expect(lynError?.type).toBe("object");
    expect([...(lynError?.required ?? [])].sort()).toEqual(["code", "message"]);
    expect(lynError?.properties?.code).toMatchObject({ type: "string" });
    expect(lynError?.properties?.message).toMatchObject({ type: "string" });
    expect(lynError?.properties).toHaveProperty("cause");
  });

  it("[OPENAPI/AC-9] documents a 400 LynError only on routes with a schema", async () => {
    const app = new Lyn({ ...TEST_LYN_CONFIG, openapi: { info: INFO } })
      .post("/products", ({ body }) => body, { body: z.object({ name: z.string() }) })
      .get("/products/:id", ({ params }) => params, { params: z.object({ id: z.number() }) })
      .get("/search", ({ query }) => query, { query: z.object({ q: z.string() }) })
      .get("/health", () => "ok");
    const paths = (await specOf(app)).paths;

    expect(errorSchemaOf(paths["/products"]?.post, "400")).toEqual(LYN_ERROR_REF);
    expect(errorSchemaOf(paths["/products/{id}"]?.get, "400")).toEqual(LYN_ERROR_REF);
    expect(errorSchemaOf(paths["/search"]?.get, "400")).toEqual(LYN_ERROR_REF);
    expect(paths["/health"]?.get?.responses).not.toHaveProperty("400");
  });

  it("[OPENAPI/AC-10] documents 401, 403 and the session cookie on auth routes", async () => {
    const app = authApp({ emailAndPassword: true }, authSchema)
      .get("/me", ({ user }) => user, { auth: true })
      .get("/public", () => "ok");
    const spec = await specOf(app);
    const me = spec.paths["/me"]?.get;

    expect(errorSchemaOf(me, "401")).toEqual(LYN_ERROR_REF);
    expect(errorSchemaOf(me, "403")).toEqual(LYN_ERROR_REF);
    const schemes = spec.components?.securitySchemes ?? {};
    const cookieScheme = Object.entries(schemes).find(([, scheme]) => scheme.in === "cookie");
    expect(cookieScheme?.[1]).toMatchObject({ type: "apiKey", in: "cookie", name: SESSION_COOKIE });
    expect(me?.security).toContainEqual({ [cookieScheme![0]]: [] });

    const publicRoute = spec.paths["/public"]?.get;
    expect(publicRoute?.security).toBeUndefined();
    expect(publicRoute?.responses).not.toHaveProperty("401");
    expect(publicRoute?.responses).not.toHaveProperty("403");
  });

  it("[OPENAPI/AC-10] documents 401 and 403 on a route with a permission guard", async () => {
    const app = authApp(fullAuthConfig, fullAuthSchema).delete("/projects", () => undefined, {
      auth: { permission: { organization: ["update"] }, organization: "active" },
    });
    const removeUser = (await specOf(app)).paths["/projects"]?.delete;

    expect(errorSchemaOf(removeUser, "401")).toEqual(LYN_ERROR_REF);
    expect(errorSchemaOf(removeUser, "403")).toEqual(LYN_ERROR_REF);
    expect(removeUser?.security?.length).toBeGreaterThan(0);
  });

  it("[OPENAPI/AC-11] adds the bearer and API key schemes when their plugins are on", async () => {
    const app = authApp(fullAuthConfig, fullAuthSchema).get("/me", ({ user }) => user, {
      auth: { role: "admin" },
    });
    const spec = await specOf(app);
    const schemes = Object.values(spec.components?.securitySchemes ?? {});

    expect(schemes).toContainEqual(expect.objectContaining({ type: "http", scheme: "bearer" }));
    expect(schemes).toContainEqual(expect.objectContaining({ type: "apiKey", in: "header" }));
    const me = spec.paths["/me"]?.get;
    const schemeNames = Object.keys(spec.components?.securitySchemes ?? {}).sort();
    expect(schemeNames).toHaveLength(3);
    expect(me?.security?.map((requirement) => Object.entries(requirement)).sort()).toEqual(
      schemeNames.map((name) => [[name, []]])
    );
    expect(errorSchemaOf(me, "401")).toEqual(LYN_ERROR_REF);
    expect(errorSchemaOf(me, "403")).toEqual(LYN_ERROR_REF);
  });

  it("[OPENAPI/AC-12] documents 404 on routes guarded by an organization", async () => {
    const app = authApp(fullAuthConfig, fullAuthSchema)
      .get("/orgs/:id", () => "ok", {
        params: z.object({ id: z.string() }),
        auth: { permission: { organization: ["update"] }, organization: { param: "id" } },
      })
      .get("/me", ({ user }) => user, { auth: true });
    const paths = (await specOf(app)).paths;

    expect(errorSchemaOf(paths["/orgs/{id}"]?.get, "404")).toEqual(LYN_ERROR_REF);
    expect(paths["/me"]?.get?.responses).not.toHaveProperty("404");
  });
});
