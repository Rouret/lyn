import { applyMigrations, assertMigrationsExist } from "#lyn/migrations";
import { loadAuthPaths, loadDatabasePaths } from "#lyn/project-config";
import { SQL } from "bun";
import { afterAll, afterEach, describe, expect, it } from "bun:test";
import { cp, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

const TEST_DATABASE_URL = Bun.env.TEST_DATABASE_URL;
const REPO_ROOT = join(import.meta.dir, "..");

const projects: string[] = [];

const createProject = async (files: Record<string, string> = {}) => {
  const project = await mkdtemp(join(tmpdir(), "lyn-project-config-"));
  projects.push(project);
  for (const [path, content] of Object.entries(files)) await Bun.write(join(project, path), content);
  return project;
};

afterEach(async () => {
  await Promise.all(projects.splice(0).map((project) => rm(project, { recursive: true, force: true })));
});

describe("project paths", () => {
  it("defaults the database and auth paths without lyn.config.ts", async () => {
    const project = await createProject();

    expect(await loadDatabasePaths(project)).toEqual({
      projectRoot: project,
      schema: join(project, "src/db/schema.ts"),
      migrations: join(project, "drizzle"),
    });
    expect(await loadAuthPaths(project)).toEqual({
      projectRoot: project,
      config: join(project, "src/auth.ts"),
      schema: join(project, "src/db/auth-schema.ts"),
    });
  });

  it("reads the paths of lyn.config.ts, relative to the project", async () => {
    const project = await createProject({
      "lyn.config.ts": `export default {
        database: { schema: "db/tables.ts", migrations: "migrations" },
        auth: { config: "auth/index.ts", schema: "db/auth.ts" },
      };`,
    });

    expect(await loadDatabasePaths(project)).toEqual({
      projectRoot: project,
      schema: join(project, "db/tables.ts"),
      migrations: join(project, "migrations"),
    });
    expect(await loadAuthPaths(project)).toEqual({
      projectRoot: project,
      config: join(project, "auth/index.ts"),
      schema: join(project, "db/auth.ts"),
    });
  });

  it("keeps the defaults of a section lyn.config.ts leaves out", async () => {
    const project = await createProject({
      "lyn.config.ts": `export default { database: { migrations: "migrations" } };`,
    });

    expect((await loadDatabasePaths(project)).schema).toBe(join(project, "src/db/schema.ts"));
    expect((await loadAuthPaths(project)).config).toBe(join(project, "src/auth.ts"));
  });

  it("refuses a lyn.config.ts without a default export", async () => {
    const project = await createProject({ "lyn.config.ts": `export const config = {};` });

    await expect(loadDatabasePaths(project)).rejects.toThrow(
      "lyn.config.ts must export its config: export default defineConfig({ ... })"
    );
  });
});

describe("migrations folder", () => {
  it("refuses a missing folder, naming it relative to the project", async () => {
    const project = await createProject();

    expect(() => assertMigrationsExist(paths(project, "drizzle"))).toThrow(
      "No migrations in drizzle: run `lyn db generate` first"
    );
  });

  it("refuses a folder without any .sql file", async () => {
    const project = await createProject({ "drizzle/meta/_journal.json": "{}" });

    expect(() => assertMigrationsExist(paths(project, "drizzle"))).toThrow("No migrations in drizzle");
  });

  it("accepts a folder with a .sql file", async () => {
    const project = await createProject({ "drizzle/0000_init.sql": "select 1;" });

    expect(() => assertMigrationsExist(paths(project, "drizzle"))).not.toThrow();
  });
});

const paths = (projectRoot: string, migrations: string) => ({
  projectRoot,
  schema: join(projectRoot, "src/db/schema.ts"),
  migrations: join(projectRoot, migrations),
});

describe.skipIf(!TEST_DATABASE_URL)("applyMigrations", () => {
  // A pool-level timeout: applyMigrations must lift it while migrating, then give it back.
  const client = new SQL(TEST_DATABASE_URL ?? "", { max: 1, connection: { statement_timeout: 5000 } });

  const cleanUp = async () => {
    await client`drop table if exists migrated_notes`;
    await client`drop schema if exists drizzle cascade`;
  };

  afterAll(async () => {
    await cleanUp();
    await client.close();
  });

  it("applies the migrations once, on a pool of one, and gives the statement timeout back", async () => {
    await cleanUp();
    const project = await createProject();
    await cp(join(REPO_ROOT, "test/fixtures/migrations"), join(project, "drizzle"), { recursive: true });

    await applyMigrations(client, join(project, "drizzle"));
    await applyMigrations(client, join(project, "drizzle"));

    const [{ count }] = await client`select count(*)::int as count from drizzle.__drizzle_migrations`;
    expect(count).toBe(1);
    await client`insert into migrated_notes (body) values ('hello')`;
    const [{ statement_timeout }] = await client`show statement_timeout`;
    expect(statement_timeout).toBe("5s");
  });
});
