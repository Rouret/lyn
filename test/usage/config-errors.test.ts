import { Lyn, LynConfigError } from "@rouret/lyn";
import { describe, expect, it } from "bun:test";
import { TEST_LYN_CONFIG } from "test/constantsTest";

const expectConfigError = (build: () => unknown, message: string | RegExp) => {
  let thrown: unknown;
  try {
    build();
  } catch (error) {
    thrown = error;
  }
  expect(thrown).toBeInstanceOf(LynConfigError);
  expect(thrown).toBeInstanceOf(Error);
  expect((thrown as Error).name).toBe("LynConfigError");
  expect((thrown as Error).message).toMatch(message);
};

const app = () => new Lyn(TEST_LYN_CONFIG);

describe("[USAGE/AC-6] configuration errors", () => {
  it.each([
    ["an empty route path", () => app().get("", () => "x"), "Route path cannot be empty"],
    ["a path without a leading slash", () => app().get("items", () => "x"), 'Route path must start with "/": items'],
    ["a wildcard before the end", () => app().get("/a/*/b", () => "x"), "Wildcard must be the last segment: /a/*/b"],
    [
      "a duplicate route",
      () => app().get("/items/:id", () => "x").get("/items/:itemId", () => "y"),
      /GET \/items\/:itemId/,
    ],
    [
      "a route under a reserved prefix",
      () => new Lyn({ ...TEST_LYN_CONFIG, openapi: { info: { title: "T", version: "1" } } }).get("/openapi.json", () => "x"),
      "Route path /openapi.json is reserved: /openapi.json belongs to openapi",
    ],
    [
      "a non-positive request timeout",
      () => new Lyn({ ...TEST_LYN_CONFIG, server: { requestTimeoutMs: 0 } }),
      "server.requestTimeoutMs must be a positive integer",
    ],
    [
      "a non-positive body limit",
      () => new Lyn({ ...TEST_LYN_CONFIG, server: { maxBodyBytes: -1 } }),
      "server.maxBodyBytes must be a positive integer",
    ],
    [
      "an empty allowed hosts list",
      () => new Lyn({ ...TEST_LYN_CONFIG, server: { allowedHosts: [] } }),
      "server.allowedHosts must list at least one host",
    ],
    [
      "a blank client IP header",
      () => new Lyn({ ...TEST_LYN_CONFIG, server: { clientIp: { header: "" } } }),
      "server.clientIp.header must be a non-empty header name",
    ],
    [
      "a wildcard origin with credentials",
      () => new Lyn({ ...TEST_LYN_CONFIG, cors: { origin: "*", credentials: true, allowedHeaders: ["x"] } }),
      'CORS origin "*" cannot be used with credentials: list the allowed origins instead',
    ],
    [
      "a non-positive rate limit",
      () => new Lyn({ ...TEST_LYN_CONFIG, rateLimit: { max: 0 } }),
      "rateLimit.max must be a positive integer",
    ],
  ] as const)("throws a LynConfigError for %s", (_, build, message) => {
    expectConfigError(build, message);
  });
});
