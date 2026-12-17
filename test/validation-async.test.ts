import { Lyn } from "#lyn/index";
import { describe, expect, it } from "bun:test";
import { TEST_LYN_CONFIG } from "test/constantsTest";
import { createTestClient } from "testing/utilsTest";
import z from "zod";

const TAKEN = "taken@example.com";
const isFree = async (email: string) => {
  await Bun.sleep(1);
  return email !== TAKEN;
};
const TAKEN_MESSAGE = "Email already taken";

const freeEmail = z.string().refine(isFree, { message: TAKEN_MESSAGE });

const createApp = () =>
  new Lyn(TEST_LYN_CONFIG)
    .post("/users", ({ body }) => ({ email: body.email }), {
      body: z.object({ email: freeEmail }),
    })
    .get("/users", ({ query }) => ({ email: query.email }), {
      query: z.object({ email: z.string() }).refine(({ email }) => isFree(email), { message: TAKEN_MESSAGE }),
    })
    .get("/users/:email", ({ params }) => ({ email: params.email }), {
      params: z.object({ email: z.string() }).refine(({ email }) => isFree(email), { message: TAKEN_MESSAGE }),
    });

const expectTakenError = async (response: Response) => {
  expect(response.status).toBe(400);
  const body = (await response.json()) as { code: string; cause: { message: string }[] };
  expect(body.code).toBe("VALIDATION");
  expect(body.cause.map((issue) => issue.message)).toContain(TAKEN_MESSAGE);
};

describe("[VALIDATION] async refinements", () => {
  it("[VALIDATION/AC-7] answers 400 VALIDATION when an async body refinement fails", async () => {
    const response = await createTestClient(createApp()).post("/users", { email: TAKEN });

    await expectTakenError(response);
  });

  it("[VALIDATION/AC-8] runs the handler when an async body refinement passes", async () => {
    const response = await createTestClient(createApp()).post("/users", { email: "free@example.com" });

    expect(response.status).toBe(201);
    expect(await response.json()).toEqual({ email: "free@example.com" });
  });

  it("[VALIDATION/AC-9] validates async refinements on query and params", async () => {
    const client = createTestClient(createApp());

    await expectTakenError(await client.get(`/users?email=${TAKEN}`));
    await expectTakenError(await client.get(`/users/${TAKEN}`));
    const query = await client.get("/users?email=free@example.com");
    const params = await client.get("/users/free@example.com");
    expect([query.status, params.status]).toEqual([200, 200]);
    expect(await query.json()).toEqual({ email: "free@example.com" });
    expect(await params.json()).toEqual({ email: "free@example.com" });
  });

  it("[VALIDATION/AC-10] answers synchronous schemas without awaiting", () => {
    const app = new Lyn(TEST_LYN_CONFIG).get("/items/:id", ({ params, query }) => ({ ...params, ...query }), {
      params: z.object({ id: z.number() }),
      query: z.object({ sort: z.enum(["asc", "desc"]) }),
    });
    const dispatch = (app as unknown as { dispatch: (request: Request, client: object) => unknown }).dispatch.bind(app);

    const result = dispatch(new Request("http://lyn.test/items/1?sort=asc"), {});

    expect(result).toBeInstanceOf(Response);
  });
});

const DOCS_PAGE = `${import.meta.dir}/../docs/essentials/validation.md`;

it("[VALIDATION/AC-11] the docs say async refinements work on body, params and query", async () => {
  const docs = await Bun.file(DOCS_PAGE).text();

  expect(docs).toContain("Async refinements work on `body`, `params` and `query`");
});

it("[VALIDATION] a rejecting async refinement runs once and answers 500", async () => {
  let calls = 0;
  const databaseDown = z.string().refine(async () => {
    calls++;
    throw new Error("database down");
  });
  const app = new Lyn(TEST_LYN_CONFIG)
    .post("/users", () => "ok", { body: z.object({ email: databaseDown }) })
    .get("/users", () => "ok", { query: z.object({ email: databaseDown }) });
  const client = createTestClient(app);

  const body = await client.post("/users", { email: "a@example.com" });
  const query = await client.get("/users?email=a@example.com");

  expect([body.status, query.status]).toEqual([500, 500]);
  expect(calls).toBe(2);
});
