import { $, Glob } from "bun";
import { devDependencies } from "../package.json";

const WORK_DIR = `${Bun.env.TMPDIR ?? "/tmp"}/lyn-package-check-${crypto.randomUUID()}`;
const CONSUMER_DIR = `${WORK_DIR}/consumer`;
const MIGRATIONS_DIR = "migrations";
const OK_STATUS = 200;
const CREATED_STATUS = 201;
const UNAUTHORIZED_STATUS = 401;
const CHECK_ENV = {
  NODE_ENV: "development",
  BETTER_AUTH_SECRET: "consumer-check-secret-0123456789abcdef",
  BETTER_AUTH_URL: "http://localhost:3000",
};

const consumerFiles = (tarball: string): Record<string, string> => ({
  "package.json": JSON.stringify({
    name: "lyn-consumer",
    private: true,
    type: "module",
    dependencies: { "@rouret/lyn": `file:${tarball}` },
    devDependencies: {
      "@types/bun": devDependencies["@types/bun"],
      typescript: devDependencies.typescript,
    },
  }),
  "tsconfig.json": JSON.stringify({
    compilerOptions: {
      lib: ["ESNext"],
      target: "ESNext",
      module: "Preserve",
      moduleResolution: "bundler",
      verbatimModuleSyntax: true,
      strict: true,
      skipLibCheck: true,
      noEmit: true,
      types: ["bun"],
    },
  }),
  "lyn.config.ts": `import { defineConfig } from "@rouret/lyn/config";

export default defineConfig({ database: { migrations: "${MIGRATIONS_DIR}" } });
`,
  "src/db/schema.ts": `import { jsonb, pgTable, text, uuid } from "@rouret/lyn/db";

export const notes = pgTable("notes", {
  id: uuid().primaryKey().defaultRandom(),
  title: text().notNull(),
  meta: jsonb(),
});
`,
  "src/auth.ts": `import { defineAuth, username } from "@rouret/lyn/auth";

export const authConfig = defineAuth({ emailAndPassword: true, plugins: [username()] });
`,
  "src/auth-app.ts": `import { Lyn } from "@rouret/lyn";
import { authConfig } from "./auth";
import * as schema from "./db/schema";
import * as authSchema from "./db/auth-schema";

export const authApp = () =>
  new Lyn({
    start: { hideLynLogo: true },
    database: { schema: { ...schema, ...authSchema }, url: "postgres://consumer@127.0.0.1:1/never-connected" },
    auth: authConfig,
  })
    .get("/me", ({ user }) => user.email, { auth: true })
    // @ts-expect-error fails only if the auth types resolved: user may be null
    .get("/feed", ({ user }) => user.email, { auth: "optional" });
`,
  "src/app.ts": `import { Lyn, z } from "@rouret/lyn";
import * as schema from "./db/schema";

export const app = new Lyn({
  start: { hideLynLogo: true },
  database: { schema, url: "postgres://consumer@127.0.0.1:1/never-connected" },
})
  .get("/notes", ({ db }) => db.select().from(schema.notes))
  .post("/notes", ({ body }) => ({ title: body.title }), {
    body: z.object({ title: z.string() }),
  })
  // @ts-expect-error fails only if Lyn's types resolved: body has no "missing" key
  .put("/notes", ({ body }) => body.missing, { body: z.object({ title: z.string() }) });
`,
  "check.ts": `import { PgJsonb } from "@rouret/lyn/db";
import { app } from "./src/app";
import { authApp } from "./src/auth-app";
import { notes } from "./src/db/schema";

const response = await app.handle(
  new Request("http://localhost/notes", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ title: "hello" }),
  })
);
if (response.status !== ${CREATED_STATUS})
  throw new Error(\`POST /notes answered \${response.status}: \${await response.text()}\`);

const json = { a: 1 };
const columnValue: unknown = notes.meta.mapToDriverValue(json);
if (columnValue !== json)
  throw new Error("The JSON column was not patched");
const prototypeValue: unknown = PgJsonb.prototype.mapToDriverValue(json);
if (prototypeValue === json)
  throw new Error("The JSON patch leaked onto PgJsonb.prototype");

const withAuth = authApp();
if (typeof withAuth.auth.api.isUsernameAvailable !== "function")
  throw new Error("A plugin imported from @rouret/lyn/auth was not registered");
const ok = await withAuth.handle(new Request("http://localhost/api/auth/ok"));
if (ok.status !== ${OK_STATUS}) throw new Error(\`GET /api/auth/ok answered \${ok.status}\`);
const me = await withAuth.handle(new Request("http://localhost/me"));
if (me.status !== ${UNAUTHORIZED_STATUS}) throw new Error(\`GET /me without a session answered \${me.status}\`);

console.log("handle(), auth and the shared drizzle-orm instance work");
`,
});

const step = (title: string) => console.log(`\n▶ ${title}`);

const RELATIVE_IMPORT = /from "(\.\/[^"]+)"/g;

// better-auth adds ~50 ms to startup: only @rouret/lyn/auth may load it.
const assertMainEntryLoadsNoBetterAuth = async (distDir: string) => {
  const seen = new Set<string>();
  const visit = async (file: string) => {
    if (seen.has(file)) return;
    seen.add(file);
    const code = await Bun.file(`${distDir}/${file}`).text();
    if (/from "better-auth/.test(code))
      throw new Error(`@rouret/lyn loads better-auth through dist/${file}`);
    for (const [, path] of code.matchAll(RELATIVE_IMPORT)) await visit(path!.slice(2));
  };
  await visit("index.js");
};

const assertDefinedOnce = async (distDir: string, marker: string, what: string) => {
  const files: string[] = [];
  for await (const file of new Glob("**/*.js").scan(distDir))
    if ((await Bun.file(`${distDir}/${file}`).text()).includes(marker)) files.push(file);
  if (files.length !== 1)
    throw new Error(`${what} must live in one shared chunk, found in: ${files.join(", ") || "none"}`);
};

const assertSingleCopy = async (nodeModules: string, name: string) => {
  const copies = await Array.fromAsync(
    new Glob(`**/node_modules/${name}/package.json`).scan({ cwd: nodeModules, dot: true })
  );
  const topLevel = (await Bun.file(`${nodeModules}/${name}/package.json`).exists()) ? 1 : 0;
  if (copies.length + topLevel !== 1)
    throw new Error(`Expected one copy of ${name}, found ${copies.length + topLevel}`);
};

const packTarball = async () => {
  await $`bun pm pack --destination ${WORK_DIR}`;
  for await (const file of new Glob("*.tgz").scan({ cwd: WORK_DIR, absolute: true }))
    return file;
  throw new Error(`bun pm pack wrote no tarball to ${WORK_DIR}`);
};

try {
  step("Pack");
  const tarball = await packTarball();

  step("publint");
  await $`bun x publint run ${tarball} --strict`;

  step("Are the types wrong?");
  await $`bun x attw ${tarball} --profile esm-only`;

  step("Install in a consumer project");
  for (const [path, content] of Object.entries(consumerFiles(tarball)))
    await Bun.write(`${CONSUMER_DIR}/${path}`, content);
  await $`bun install`.cwd(CONSUMER_DIR);

  step("lyn auth generate (consumer without better-auth or drizzle-kit of its own)");
  await $`bun x lyn auth generate`.cwd(CONSUMER_DIR);

  step("@rouret/lyn does not load better-auth");
  await assertMainEntryLoadsNoBetterAuth(`${CONSUMER_DIR}/node_modules/@rouret/lyn/dist`);

  step("One copy of better-auth, one logger across entries");
  for (const name of ["better-auth", "@better-auth/core", "drizzle-orm"])
    await assertSingleCopy(`${CONSUMER_DIR}/node_modules`, name);
  const distDir = `${CONSUMER_DIR}/node_modules/@rouret/lyn/dist`;
  await assertDefinedOnce(distDir, 'msgPrefix: "[Lyn] "', "The logger");
  await assertDefinedOnce(distDir, "new AsyncLocalStorage", "The request log storage");

  step("Type-check the consumer");
  await $`bun x tsc --noEmit`.cwd(CONSUMER_DIR);

  step("Run requests through app.handle(), with and without auth");
  await $`bun run check.ts`.cwd(CONSUMER_DIR).env({ ...Bun.env, ...CHECK_ENV });

  step("lyn --help");
  await $`bun x lyn --help`.cwd(CONSUMER_DIR);

  step("lyn db generate (lyn.config.ts + Lyn's drizzle-kit)");
  await $`bun x lyn db generate`.cwd(CONSUMER_DIR);
  const migrations = await Array.fromAsync(
    new Glob(`${MIGRATIONS_DIR}/*.sql`).scan(CONSUMER_DIR)
  );
  if (migrations.length === 0)
    throw new Error(`lyn db generate wrote no migration to ${MIGRATIONS_DIR}/`);

  console.log("\n✔ The packed package works for a consumer");
} finally {
  await $`rm -rf ${WORK_DIR}`;
}
