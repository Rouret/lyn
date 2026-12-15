import { describe, expect, it } from "bun:test";
import { Lyn, z } from "#lyn/index";
import { TEST_LYN_CONFIG } from "test/constantsTest";
import { createTestClient } from "testing/utilsTest";

describe("path params typed from the route path", () => {
  it("[ROUTE-PARAMS/AC-1] exposes a param of the path as a string without a schema", async () => {
    const app = new Lyn(TEST_LYN_CONFIG).get("/users/:id", ({ params }) => {
      params.id satisfies string;
      return { id: params.id };
    });

    expect(await (await createTestClient(app).get("/users/42")).json()).toEqual({ id: "42" });
    expect(await (await createTestClient(app).get("/users/a%20b")).json()).toEqual({ id: "a b" });
  });

  it("[ROUTE-PARAMS/AC-2] exposes every param of the path and only those", async () => {
    const app = new Lyn(TEST_LYN_CONFIG).get("/orgs/:org/users/:id", ({ params }) => {
      // @ts-expect-error name is not a param of the path
      params.name;
      return { org: params.org, id: params.id };
    });

    expect(await (await createTestClient(app).get("/orgs/acme/users/7")).json()).toEqual({ org: "acme", id: "7" });
  });

  it("[ROUTE-PARAMS/AC-3] keeps the schema types and coercion when a params schema is given", async () => {
    const app = new Lyn(TEST_LYN_CONFIG).get(
      "/users/:id",
      ({ params }) => {
        params.id satisfies number;
        return { next: params.id + 1 };
      },
      { params: z.object({ id: z.number() }) }
    );

    expect(await (await createTestClient(app).get("/users/41")).json()).toEqual({ next: 42 });
  });

  it("[ROUTE-PARAMS/AC-4] refuses a params schema key that is not in the path", () => {
    const register = () =>
      new Lyn(TEST_LYN_CONFIG).get("/users/:id", () => "x", {
        // @ts-expect-error userId is not a param of the path
        params: z.object({ userId: z.string() }),
      });

    expect(register).toThrow();
  });

  it("[ROUTE-PARAMS/AC-5] exposes no param on a route without params", () => {
    new Lyn(TEST_LYN_CONFIG).get("/health", ({ params }) => {
      // @ts-expect-error /health has no params
      return params.id;
    });
    expect(true).toBe(true);
  });
});
