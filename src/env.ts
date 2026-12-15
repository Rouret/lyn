import z from "zod";

type EnvType = "string" | "number" | "boolean" | "url";

type EnvVariableBase = {
  name: string;
  /** Fewest characters accepted, for secrets. */
  minLength?: number;
  /** Missing is allowed; the value is then `undefined`, unless there is a `default`. */
  optional?: boolean;
};

/** `default` is used when the variable is missing or blank. */
type EnvVariable = EnvVariableBase &
  (
    | { type: "string" | "url"; default?: string }
    | { type: "number"; default?: number }
    | { type: "boolean"; default?: boolean }
  );

export type EnvConfig = Record<string, EnvVariable>;

type EnvValue<TVariable extends EnvVariable> =
  | (TVariable["type"] extends "number"
      ? number
      : TVariable["type"] extends "boolean"
        ? boolean
        : string)
  | (TVariable extends { default: unknown }
      ? never
      : TVariable["optional"] extends true
        ? undefined
        : never);

type InferEnv<TConfig extends EnvConfig> = {
  [Key in keyof TConfig]: EnvValue<TConfig[Key]>;
};

const isBlank = (value: string | undefined) =>
  value === undefined || value.trim() === "";

const zNumberFromEnv = z.string().pipe(z.coerce.number());

const zBooleanFromEnv = z
  .enum(["true", "1", "false", "0"])
  .transform((value) => value === "true" || value === "1");

const ENV_PARSERS: Record<EnvType, { schema: z.ZodType; expected: string }> = {
  string: { schema: z.string(), expected: "a string" },
  number: { schema: zNumberFromEnv, expected: "a number" },
  boolean: { schema: zBooleanFromEnv, expected: "true, false, 1 or 0" },
  url: { schema: z.url({ protocol: /^https?$/ }), expected: "an http(s) URL" },
};

export class LynEnvError extends Error {
  constructor(problems: string[]) {
    super(
      ["Invalid environment variables:", ...problems.map((p) => `  - ${p}`)].join(
        "\n"
      )
    );
    this.name = "LynEnvError";
  }
}

export const lynEnvConfig = {
  nodeEnv: { name: "NODE_ENV", type: "string" },
} as const satisfies EnvConfig;

export type LynEnv<TEnvConfig extends EnvConfig = {}> = InferEnv<
  typeof lynEnvConfig & TEnvConfig
>;

const readEnv = (config: EnvConfig) => {
  const env: Record<string, unknown> = {};
  const problems: string[] = [];

  for (const [key, variable] of Object.entries(config)) {
    const { name, type, minLength, optional } = variable;
    const rawValue = Bun.env[name];
    if (isBlank(rawValue)) {
      if (variable.default !== undefined) env[key] = variable.default;
      else if (!optional) problems.push(`${name}: missing`);
      continue;
    }
    if (minLength !== undefined && rawValue!.length < minLength) {
      problems.push(`${name}: expected at least ${minLength} characters`);
      continue;
    }

    const { schema, expected } = ENV_PARSERS[type];
    const { success, data } = schema.safeParse(rawValue);
    if (!success) {
      problems.push(`${name}: expected ${expected}`);
      continue;
    }

    env[key] = data;
  }

  return { env, problems };
};

export const parseEnvs = <TConfigs extends EnvConfig[]>(
  ...configs: TConfigs
): { [Index in keyof TConfigs]: InferEnv<TConfigs[Index]> } => {
  const results = configs.map(readEnv);
  const problems = results.flatMap((result) => result.problems);
  if (problems.length > 0) throw new LynEnvError(problems);
  return results.map((result) => result.env) as {
    [Index in keyof TConfigs]: InferEnv<TConfigs[Index]>;
  };
};
