import type { EnvConfig, LynEnv } from "#lyn/env";
import type { LynError } from "#lyn/error";
import type { Authenticate, Authorize } from "#lyn/features/auth";
import type { LynConfig, LynSupportedMethods, Route, RouteHandler } from "#lyn/types";

export type ClientInfo = {
  /** Client IP from `server.clientIp`, `undefined` when `handle()` runs without `{ ip }`. */
  ip: string | undefined;
};

export type FeatureRoute = {
  method: LynSupportedMethods;
  path: string;
  handler: RouteHandler<undefined, undefined, undefined, {}>;
};

export type Feature = {
  context?: Record<string, unknown>;
  /** Routes the feature serves; user routes under `reservedPrefixes` are refused. */
  routes?: FeatureRoute[];
  reservedPrefixes?: string[];
  /** Runs before validation on routes declaring `auth`. */
  authenticate?: Authenticate;
  /** Runs after validation on routes declaring a role or permission guard. */
  authorize?: Authorize;
  /** Path written in the request log instead of the real one (it may hold a token). */
  logPath?: (pathname: string) => string | undefined;
  onRequest?: (request: Request, client: ClientInfo) => Promise<LynError | undefined>;
  onStart?: () => Promise<void>;
  onStop?: () => Promise<void>;
  onResponse?: (request: Request, response: Response) => Response;
  /** Called for each user route, after the constructor; feature routes are not passed. */
  onRoute?: (route: Route<any, any, any, any>) => void;
  mapError?: (error: unknown) => LynError | Response | undefined;
};

type FeatureEnv = {
  app: LynEnv;
  own: Record<string, unknown>;
  /** Context of the features created before this one. */
  context: Record<string, unknown>;
};

type FeatureSetup = {
  env?: EnvConfig;
  create: (env: FeatureEnv) => Feature;
};

export type FeatureDefinition = (
  config: LynConfig<any, any, any>
) => FeatureSetup | undefined;
