import { coerceValue } from "#lyn/coerce";
import type { ParamsSchema } from "#lyn/types";

export const coerceParams = (
  params: Record<string, string>,
  schema: NonNullable<ParamsSchema>
) => {
  return Object.fromEntries(
    Object.entries(params).map(([key, rawValue]) => {
      const field = schema.shape[key];
      return [key, field ? coerceValue(field, rawValue) : rawValue];
    })
  );
};
