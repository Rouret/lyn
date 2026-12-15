import { describe, expect, it } from "bun:test";
import { Lyn, z } from "#lyn/index";
import { TEST_LYN_CONFIG } from "test/constantsTest";

const request = (path: string) => new Request(`http://localhost${path}`);
const UUID = "3f2b8c1e-6d4a-4f7b-9a2e-1c5d8e7f6a90";

describe("common zod schemas in query and params", () => {
  it("[VALIDATION/AC-1] accepts enums and string formats in the query and types them", async () => {
    const app = new Lyn(TEST_LYN_CONFIG).get(
      "/events",
      ({ query }) => {
        query.kind satisfies "talk" | "workshop";
        query.since satisfies string | undefined;
        query.owner satisfies string;
        return query;
      },
      {
        query: z.object({
          kind: z.enum(["talk", "workshop"]),
          since: z.iso.datetime().optional(),
          owner: z.uuid(),
        }),
      }
    );

    const ok = await app.handle(request(`/events?kind=talk&since=2026-12-15T10:00:00Z&owner=${UUID}`));
    expect(ok.status).toBe(200);
    expect(await ok.json()).toEqual({ kind: "talk", since: "2026-12-15T10:00:00Z", owner: UUID });

    const badEnum = await app.handle(request(`/events?kind=meetup&owner=${UUID}`));
    expect(badEnum.status).toBe(400);
    expect(((await badEnum.json()) as { code: string }).code).toBe("VALIDATION");
  });

  it("[VALIDATION/AC-2] coerces .default() fields like the field they wrap", async () => {
    const app = new Lyn(TEST_LYN_CONFIG).get(
      "/pages",
      ({ query }) => {
        query.page satisfies number;
        query.draft satisfies boolean;
        return query;
      },
      { query: z.object({ page: z.number().default(1), draft: z.boolean().default(false) }) }
    );

    expect(await (await app.handle(request("/pages?page=2&draft=true"))).json()).toEqual({ page: 2, draft: true });
    expect(await (await app.handle(request("/pages"))).json()).toEqual({ page: 1, draft: false });
  });

  it("[VALIDATION/AC-3] reads repeated query values as a coerced array", async () => {
    const app = new Lyn(TEST_LYN_CONFIG).get(
      "/search",
      ({ query }) => {
        query.ids satisfies number[];
        query.tags satisfies string[] | undefined;
        return query;
      },
      { query: z.object({ ids: z.array(z.number()), tags: z.array(z.string()).optional() }) }
    );

    expect(await (await app.handle(request("/search?ids=1&ids=2&tags=coast"))).json()).toEqual({
      ids: [1, 2],
      tags: ["coast"],
    });
    expect(await (await app.handle(request("/search?ids=3"))).json()).toEqual({ ids: [3] });
    expect((await app.handle(request("/search?ids=x"))).status).toBe(400);
  });

  it("[VALIDATION/AC-4] accepts enums and string formats in params and rejects invalid values", async () => {
    const app = new Lyn(TEST_LYN_CONFIG).get(
      "/events/:kind/:id",
      ({ params }) => {
        params.kind satisfies "talk" | "workshop";
        params.id satisfies string;
        return params;
      },
      { params: z.object({ kind: z.enum(["talk", "workshop"]), id: z.uuid() }) }
    );

    const ok = await app.handle(request(`/events/talk/${UUID}`));
    expect(await ok.json()).toEqual({ kind: "talk", id: UUID });
    expect((await app.handle(request("/events/talk/not-a-uuid"))).status).toBe(400);
    expect((await app.handle(request(`/events/meetup/${UUID}`))).status).toBe(400);
  });

  it("[VALIDATION/AC-5] still refuses objects and nested arrays in query and params", () => {
    const app = new Lyn(TEST_LYN_CONFIG);
    // @ts-expect-error query fields cannot be objects
    app.get("/a", () => "x", { query: z.object({ filter: z.object({ name: z.string() }) }) });
    // @ts-expect-error query fields cannot be nested arrays
    app.get("/b", () => "x", { query: z.object({ grid: z.array(z.array(z.number())) }) });
    // @ts-expect-error params fields cannot be arrays
    app.get("/c/:id", () => "x", { params: z.object({ id: z.array(z.string()) }) });
    expect(true).toBe(true);
  });
});
