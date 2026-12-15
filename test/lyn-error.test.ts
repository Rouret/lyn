import * as lyn from "@rouret/lyn";
import { Lyn } from "@rouret/lyn";
import { expect, it } from "bun:test";
import { TEST_LYN_CONFIG } from "test/constantsTest";
import { createTestClient } from "testing/utilsTest";

const LynError = lyn.LynError;

const appThrowing = (build: () => Error) =>
  new Lyn(TEST_LYN_CONFIG).get("/thing", () => {
    throw build();
  });

it("[ERRORS/AC-1] a thrown LynError answers its status, code and message as JSON", async () => {
  const response = await createTestClient(
    appThrowing(() => new LynError("POST_NOT_FOUND", 404, "Post not found"))
  ).get("/thing");

  expect(response.status).toBe(404);
  expect(response.headers.get("content-type")).toBe("application/json");
  expect(response.headers.get("x-request-id")).toBeTruthy();
  expect(await response.json()).toEqual({ code: "POST_NOT_FOUND", message: "Post not found" });
});

it("[ERRORS/AC-2] the cause of a LynError is sent in the body", async () => {
  const response = await createTestClient(
    appThrowing(() => new LynError("SLUG_TAKEN", 409, "Slug taken", { field: "slug" }))
  ).get("/thing");

  expect(response.status).toBe(409);
  expect(await response.json()).toEqual({ code: "SLUG_TAKEN", message: "Slug taken", cause: { field: "slug" } });
});

it("[ERRORS/AC-3] headers set on a LynError are on the response", async () => {
  const response = await createTestClient(
    appThrowing(() => {
      const error = new LynError("BUSY", 503, "Try again later");
      error.headers.set("Retry-After", "5");
      return error;
    })
  ).get("/thing");

  expect(response.status).toBe(503);
  expect(response.headers.get("retry-after")).toBe("5");
});

it("[ERRORS/AC-4] a LynError with a status outside 400-599 answers a generic 500", async () => {
  expect(LynError).toBeFunction();
  const response = await createTestClient(
    appThrowing(() => new LynError("ODD", 302, "secret detail"))
  ).get("/thing");

  expect(response.status).toBe(500);
  expect(await response.json()).toEqual({ code: "INTERNAL_SERVER_ERROR", message: "Internal Server Error" });
});

it("[ERRORS/AC-5] LynError is a typed public class", () => {
  const error: lyn.LynError = new LynError("POST_NOT_FOUND", 404, "Post not found");
  const code: string = error.code;
  const status: number = error.status;

  expect(error).toBeInstanceOf(Error);
  expect(error).toBeInstanceOf(LynError);
  expect({ code, status }).toEqual({ code: "POST_NOT_FOUND", status: 404 });
});

const EXAMPLE_SOURCES = `${import.meta.dir}/../examples/feedback-board/src`;
const DOCS_PAGE = `${import.meta.dir}/../docs/essentials/errors.md`;

it("[ERRORS/AC-6] the example and the docs use the exported LynError", async () => {
  const errors = await Bun.file(`${EXAMPLE_SOURCES}/errors.ts`).text();
  const posts = await Bun.file(`${EXAMPLE_SOURCES}/routes/posts.ts`).text();
  const boards = await Bun.file(`${EXAMPLE_SOURCES}/routes/boards.ts`).text();
  const docs = await Bun.file(DOCS_PAGE).text();

  for (const source of [errors, posts, boards]) {
    expect(source).not.toContain("httpError");
    expect(source).not.toContain("TODO(lyn)");
  }
  expect(posts).toContain("new LynError(");
  expect(boards).toContain("new LynError(");
  expect(docs).toContain('import { LynError } from "@rouret/lyn"');
  expect(docs).not.toContain("isLynError");
});
