export type LynCliConfig = {
  database?: {
    /** Drizzle schema file, relative to the project root. Defaults to `src/db/schema.ts`. */
    schema?: string;
    /** Folder of the generated SQL migrations. Defaults to `drizzle`. */
    migrations?: string;
  };
  auth?: {
    /** Module exporting `authConfig` (or a default export) from `defineAuth`. Defaults to `src/auth.ts`. */
    config?: string;
    /** File written by `lyn auth generate`. Defaults to `src/db/auth-schema.ts`. */
    schema?: string;
  };
};

export const defineConfig = (config: LynCliConfig): LynCliConfig => config;
