import type { AuthEmail } from "#lyn/auth";
import { getTableName, is, Table } from "#lyn/db";
import type { SQL } from "bun";
import { generateDrizzleJson, generateMigration } from "drizzle-kit/api";

export const TEST_DATABASE_URL = Bun.env.TEST_DATABASE_URL;
export const BASE_URL = "http://localhost:3000";
export const AUTH_ENV = {
  BETTER_AUTH_SECRET: "k3dP9vQ2xL7mN4wR8tY1zB6cF5hJ0sAa",
  BETTER_AUTH_URL: BASE_URL,
};
export const PASSWORD = "correct horse battery staple";

let nextIp = 1;
export const uniqueIp = () => `203.0.${Math.floor(nextIp / 250)}.${(nextIp++ % 250) + 1}`;
export const uniqueEmail = () => `user-${crypto.randomUUID()}@example.com`;

export const withEnv = <T>(values: Record<string, string>, run: () => T): T => {
  const previous = Object.fromEntries(Object.keys(values).map((name) => [name, Bun.env[name]]));
  Object.assign(Bun.env, values);
  try {
    return run();
  } finally {
    for (const [name, value] of Object.entries(previous)) {
      if (value === undefined) delete Bun.env[name];
      else Bun.env[name] = value;
    }
  }
};

type HandlesRequests = { handle: (request: Request, client?: { ip?: string }) => Promise<Response> };

export const authRequest = (
  app: HandlesRequests,
  path: string,
  { body, cookie, ip = uniqueIp(), headers = {}, method }: {
    body?: unknown;
    cookie?: string;
    ip?: string;
    headers?: Record<string, string>;
    method?: string;
  } = {}
) =>
  app.handle(
    new Request(`${BASE_URL}${path}`, {
      method: method ?? (body === undefined ? "GET" : "POST"),
      headers: {
        ...(body === undefined ? {} : { "content-type": "application/json" }),
        ...(cookie ? { cookie } : {}),
        ...headers,
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    }),
    { ip }
  );

export const cookieOf = (response: Response) =>
  response.headers
    .getSetCookie()
    .map((cookie) => cookie.split(";")[0])
    .join("; ");

export const flushEmails = () => Bun.sleep(10);

export const pathOf = (url: string) => {
  const { pathname, search } = new URL(url);
  return pathname + search;
};

export const signUpVerified = async (app: HandlesRequests, emails: AuthEmail[], email = uniqueEmail()) => {
  await authRequest(app, "/api/auth/sign-up/email", { body: { email, password: PASSWORD, name: "Ada" } });
  await flushEmails();
  const verification = emails.find((sent) => sent.to === email && sent.kind === "verify-email");
  await authRequest(app, pathOf(verification!.url!));
  return email;
};

export const signIn = async (app: HandlesRequests, email: string, ip = uniqueIp()) => {
  const response = await authRequest(app, "/api/auth/sign-in/email", {
    body: { email, password: PASSWORD },
    ip,
  });
  return { response, cookie: cookieOf(response) };
};

const tableNamesOf = (schema: Record<string, unknown>) =>
  Object.values(schema)
    .filter((value) => is(value, Table))
    .map((table) => getTableName(table as Table));

export const dropTables = async (sql: SQL, schema: Record<string, unknown>) => {
  for (const name of tableNamesOf(schema)) await sql.unsafe(`drop table if exists "${name}" cascade`);
};

export const createTables = async (sql: SQL, schema: Record<string, unknown>) => {
  await dropTables(sql, schema);
  const statements = await generateMigration(
    generateDrizzleJson({}),
    generateDrizzleJson(schema, undefined, undefined, "snake_case")
  );
  for (const statement of statements) await sql.unsafe(statement);
};
