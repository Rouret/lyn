import type { LynCliConfig } from "#lyn/config";
import { join, relative, resolve } from "node:path";

const CONFIG_FILE = "lyn.config.ts";
const DEFAULT_SCHEMA = "src/db/schema.ts";
const DEFAULT_MIGRATIONS = "drizzle";
const DEFAULT_AUTH_CONFIG = "src/auth.ts";
const DEFAULT_AUTH_SCHEMA = "src/db/auth-schema.ts";

export type DatabasePaths = {
  projectRoot: string;
  schema: string;
  migrations: string;
};

const importConfig = async (projectRoot: string): Promise<LynCliConfig> => {
  const configPath = join(projectRoot, CONFIG_FILE);
  if (!(await Bun.file(configPath).exists())) return {};

  const { default: config } = await import(configPath);
  if (typeof config !== "object" || config === null)
    throw new Error(
      `${CONFIG_FILE} must export its config: export default defineConfig({ ... })`
    );
  return config;
};

export const loadDatabasePaths = async (
  projectRoot: string
): Promise<DatabasePaths> => {
  const { database } = await importConfig(projectRoot);
  return {
    projectRoot,
    schema: resolve(projectRoot, database?.schema ?? DEFAULT_SCHEMA),
    migrations: resolve(projectRoot, database?.migrations ?? DEFAULT_MIGRATIONS),
  };
};

export type AuthPaths = {
  projectRoot: string;
  config: string;
  schema: string;
};

export const loadAuthPaths = async (projectRoot: string): Promise<AuthPaths> => {
  const { auth } = await importConfig(projectRoot);
  return {
    projectRoot,
    config: resolve(projectRoot, auth?.config ?? DEFAULT_AUTH_CONFIG),
    schema: resolve(projectRoot, auth?.schema ?? DEFAULT_AUTH_SCHEMA),
  };
};

export const projectRelativePath = ({ projectRoot }: { projectRoot: string }, path: string) =>
  relative(projectRoot, path) || ".";
