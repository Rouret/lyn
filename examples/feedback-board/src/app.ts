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

export const createApp = ({ databaseUrl }: { databaseUrl?: string } = {}) => {
  const app: App = new Lyn({
    env: envConfig,
    database: { schema, url: databaseUrl },
    auth: authConfig,
    cors: (env) => ({
      origin: env.allowedOrigins
        .split(",")
        .map((origin) => origin.trim())
        .filter(Boolean),
      credentials: true,
      allowedHeaders: ["content-type"],
    }),
    server: { clientIp: "socket" },
  });
  return registerPostRoutes(registerBoardRoutes(app));
};
