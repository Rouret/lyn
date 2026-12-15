import { describe, expect, it } from "bun:test";
import { coerceValue, unwrapField } from "#lyn/coerce";
import { z } from "zod";

describe("unwrapField", () => {
  it("unwraps .optional() and .default() and keeps other fields", () => {
    const page = z.number();
    expect(unwrapField(page.optional())).toBe(page);
    expect(unwrapField(page.default(1))).toBe(page);
    expect(unwrapField(page)).toBe(page);
  });
});

describe("coerceValue", () => {
  it("coerces through .default() like the wrapped field", () => {
    expect(coerceValue(z.number().default(1), "2")).toBe(2);
    expect(coerceValue(z.boolean().default(false), "true")).toBe(true);
  });

  it("keeps enums and string formats as strings", () => {
    expect(coerceValue(z.enum(["1", "2"]), "1")).toBe("1");
    expect(coerceValue(z.uuid(), "42")).toBe("42");
  });
});
