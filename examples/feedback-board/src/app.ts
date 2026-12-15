import { Lyn } from "@rouret/lyn";
import { authConfig } from "./auth";
import * as schema from "./db/schema";
import { registerBoardRoutes } from "./routes/boards";
import { registerPostRoutes } from "./routes/posts";

const envConfig = {
  allowedOrigins: { name: "ALLOWED_ORIGINS", type: "string" },
  port: { name: "PORT", type: "number", default: 3000 },
} as const;

export type App = Lyn<typeof envConfig, typeof schema, typeof authConfig>;
export type Db = App["db"];

// TODO(lyn) LYN-26: the `cors` option can't use the typed `app.env`, so the
// origins are read from Bun.env a second time, unvalidated.
const allowedOriginsFromEnv = () =>
  (Bun.env.ALLOWED_ORIGINS ?? "")
    .split(",")
    .map((origin) => origin.trim())
    .filter(Boolean);

export const createApp = ({ databaseUrl }: { databaseUrl?: string } = {}) => {
  const app: App = new Lyn({
    env: envConfig,
    database: { schema, url: databaseUrl },
    auth: authConfig,
    cors: { origin: allowedOriginsFromEnv(), credentials: true, allowedHeaders: ["content-type"] },
    server: { clientIp: "socket" },
  });
  return registerPostRoutes(registerBoardRoutes(app));
};
