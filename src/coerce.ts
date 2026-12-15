import { ZodBoolean, ZodDefault, ZodNumber, ZodOptional, type ZodType } from "zod";

const BOOLEAN_VALUES: Record<string, boolean> = {
  true: true,
  "1": true,
  false: false,
  "0": false,
};

const DECIMAL_NUMBER = /^[+-]?(?:\d+(?:\.\d+)?|\.\d+)$/;

export const unwrapField = (field: ZodType): ZodType =>
  field instanceof ZodOptional || field instanceof ZodDefault ? (field.unwrap() as ZodType) : field;

export const coerceValue = (field: ZodType, rawValue: string): unknown => {
  const fieldType = unwrapField(field);

  if (fieldType instanceof ZodNumber) {
    if (!DECIMAL_NUMBER.test(rawValue)) return rawValue;
    return Number(rawValue);
  }
  if (fieldType instanceof ZodBoolean) {
    return BOOLEAN_VALUES[rawValue] ?? rawValue;
  }
  return rawValue;
};
