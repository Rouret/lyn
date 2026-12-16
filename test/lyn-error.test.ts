import * as lyn from "@rouret/lyn";
import { Lyn, LynConfigError } from "@rouret/lyn";
import { describe, expect, it } from "bun:test";
import { TEST_LYN_CONFIG } from "test/constantsTest";
import { createTestClient } from "testing/utilsTest";

const ErrorBuilder = lyn.ErrorBuilder;

const appThrowing = (build: () => Error) =>
  new Lyn(TEST_LYN_CONFIG).get("/thing", () => {
    throw build();
  });

const answer = async (build: () => Error) => {
  const response = await createTestClient(appThrowing(build)).get("/thing");
  return { response, body: await response.json() };
};

it("[ERRORS/AC-1] a predefined error answers its status, code and message as JSON", async () => {
  const PostNotFound = ErrorBuilder.notFound("POST_NOT_FOUND", "Post not found");

  const { response, body } = await answer(() => PostNotFound.build());

  expect(response.status).toBe(404);
  expect(response.headers.get("content-type")).toBe("application/json");
  expect(response.headers.get("x-request-id")).toBeTruthy();
  expect(body).toEqual({ code: "POST_NOT_FOUND", message: "Post not found" });
});

it("[ERRORS/AC-2] a builder chained in any order from status or code answers", async () => {
  const fromStatus = ErrorBuilder.status(418).code("TEAPOT").message("I am a teapot");
  const fromCode = ErrorBuilder.code("GONE").message("Gone for good").status(410);

  const first = await answer(() => fromStatus.build());
  const second = await answer(() => fromCode.build());

  expect(first.response.status).toBe(418);
  expect(first.body).toEqual({ code: "TEAPOT", message: "I am a teapot" });
  expect(second.response.status).toBe(410);
  expect(second.body).toEqual({ code: "GONE", message: "Gone for good" });
});

it("[ERRORS/AC-3] cause and headers set on the builder are on the response", async () => {
  const Busy = ErrorBuilder.status(503).code("BUSY").message("Try again later");

  const { response, body } = await answer(() =>
    Busy.cause({ retryIn: 5 }).header("Retry-After", "5").header("X-Busy", "yes").build()
  );

  expect(response.status).toBe(503);
  expect(response.headers.get("retry-after")).toBe("5");
  expect(response.headers.get("x-busy")).toBe("yes");
  expect(body).toEqual({ code: "BUSY", message: "Try again later", cause: { retryIn: 5 } });
});

it("[ERRORS/AC-4] each step returns a new builder and leaves the previous one unchanged", async () => {
  const NotFound = ErrorBuilder.status(404);
  const PostNotFound = NotFound.code("POST_NOT_FOUND").message("Post not found");
  const BoardNotFound = NotFound.code("BOARD_NOT_FOUND").message("Board not found");
  const detailed = PostNotFound.message("Post 42 not found").cause({ id: "42" }).header("X-Id", "42");

  const derived = await answer(() => detailed.build());
  const original = await answer(() => PostNotFound.build());
  const sibling = await answer(() => BoardNotFound.build());

  expect(derived.body).toEqual({ code: "POST_NOT_FOUND", message: "Post 42 not found", cause: { id: "42" } });
  expect(original.body).toEqual({ code: "POST_NOT_FOUND", message: "Post not found" });
  expect(original.response.headers.get("x-id")).toBeNull();
  expect(sibling.response.status).toBe(404);
  expect(sibling.body).toEqual({ code: "BOARD_NOT_FOUND", message: "Board not found" });
  expect(PostNotFound.build()).not.toBe(PostNotFound.build());
});

describe("[ERRORS/AC-5] a status outside 400-599 is refused at declaration", () => {
  for (const status of [200, 302, 399, 600, 404.5]) {
    it(`[ERRORS/AC-5] refuses ${status}`, () => {
      expect(() => ErrorBuilder.status(status)).toThrow(LynConfigError);
      expect(() => ErrorBuilder.code("X").message("x").status(status)).toThrow(LynConfigError);
    });
  }

  it("[ERRORS/AC-5] accepts 400 and 599", () => {
    expect(() => ErrorBuilder.status(400)).not.toThrow();
    expect(() => ErrorBuilder.status(599)).not.toThrow();
  });
});

it("[ERRORS/AC-6] status shortcuts set the matching status", () => {
  const shortcuts = {
    badRequest: 400,
    unauthorized: 401,
    forbidden: 403,
    notFound: 404,
    conflict: 409,
    tooManyRequests: 429,
  } as const;

  for (const [name, status] of Object.entries(shortcuts)) {
    const error = ErrorBuilder[name as keyof typeof shortcuts]("SOME_CODE", "Some message").build();
    expect({ name, status: error.status, code: error.code, message: error.message }).toEqual({
      name,
      status,
      code: "SOME_CODE",
      message: "Some message",
    });
  }
});

it("[ERRORS/AC-7] build returns a LynError", () => {
  const error = ErrorBuilder.conflict("ALREADY_VOTED", "You already voted").build();

  expect(error).toBeInstanceOf(lyn.LynError);
  expect(error).toBeInstanceOf(Error);
});

const EXAMPLE_SOURCES = `${import.meta.dir}/../examples/feedback-board/src`;
const DOCS_PAGE = `${import.meta.dir}/../docs/essentials/errors.md`;

it("[ERRORS/AC-8] the example and the docs declare errors with ErrorBuilder", async () => {
  const errors = await Bun.file(`${EXAMPLE_SOURCES}/errors.ts`).text();
  const posts = await Bun.file(`${EXAMPLE_SOURCES}/routes/posts.ts`).text();
  const boards = await Bun.file(`${EXAMPLE_SOURCES}/routes/boards.ts`).text();
  const docs = await Bun.file(DOCS_PAGE).text();

  for (const source of [errors, posts, boards]) {
    expect(source).not.toContain("httpError");
    expect(source).not.toContain("TODO(lyn)");
    expect(source).not.toContain("new LynError(");
  }
  expect(errors).toContain("ErrorBuilder.");
  expect(posts).toContain(".build()");
  expect(boards).toContain(".build()");
  expect(docs).toContain('import { ErrorBuilder } from "@rouret/lyn"');
  expect(docs).not.toContain("isLynError");
  expect(docs).not.toContain("new LynError(");
});

it("[ERRORS] a header set twice on the builder sends both values", async () => {
  const Moved = ErrorBuilder.status(409).code("LINKED").message("See links");

  const { response } = await answer(() => Moved.header("Link", "</a>").header("Link", "</b>").build());

  expect(response.headers.get("link")).toBe("</a>, </b>");
});
