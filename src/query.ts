import { coerceValue, unwrapField } from "#lyn/coerce";
import type { QuerySchema } from "#lyn/types";
import { ZodArray, type ZodType } from "zod";

const readField = (
  searchParams: URLSearchParams,
  key: string,
  field: ZodType
): unknown => {
  const rawValues = searchParams.getAll(key);
  if (rawValues.length === 0) return undefined;
  const fieldType = unwrapField(field);
  if (fieldType instanceof ZodArray) {
    const element = fieldType.element as ZodType;
    return rawValues.map((rawValue) => coerceValue(element, rawValue));
  }
  if (rawValues.length > 1) return rawValues;
  return coerceValue(fieldType, rawValues[0]!);
};

export const parseQuery = (
  searchParams: URLSearchParams,
  schema: NonNullable<QuerySchema>
) => {
  const rawQuery = Object.fromEntries(
    Object.entries(schema.shape)
      .map(([key, field]) => [key, readField(searchParams, key, field)])
      .filter(([, value]) => value !== undefined)
  );
  return schema.safeParse(rawQuery);
};
