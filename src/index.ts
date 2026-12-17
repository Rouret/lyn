import {
  LynEnvError,
  lynEnvConfig,
  parseEnvs,
  type EnvConfig,
  type LynEnv,
} from "#lyn/env";
import { corsFeature } from "#lyn/features/cors";
import {
  databaseFeature,
  LynDatabaseError,
  NO_DATABASE_MESSAGE,
  type DatabaseContext,
  type DatabaseOf,
  type DatabaseSchema,
} from "#lyn/features/database";
import {
  authFeature,
  LynAuthError,
  NO_AUTH_MESSAGE,
  type AuthContext,
  type AuthOf,
  type GuardContext,
  type GuardOf,
  type LynAuthDefinition,
} from "#lyn/features/auth";
import type { ClientInfo, Feature } from "#lyn/features/feature";
import { openapiFeature } from "#lyn/features/openapi";
import { rateLimitFeature } from "#lyn/features/rate-limit";
import { resolveMaxBodyBytes } from "#lyn/body";
import { LynConfigError } from "#lyn/config-error";
import {
  createClientIpResolver,
  withoutClientIpHeader,
  type ClientIpResolver,
} from "#lyn/client-ip";
import { isRequestHostAllowed, resolveAllowedHosts } from "#lyn/host";
import { internalLogger, logger } from "#lyn/logger";
import {
  handleError,
  handleRouteMatch,
  invalidHostResponse,
  isPromiseLike,
  pathnameOf,
  withoutForbiddenBody,
  resolveRequestTimeoutMs,
  securityHeadersFor,
  type RouteGuards,
  type SecurityHeaders,
} from "#lyn/request";
import { InternalServerError, isLynError, LynError } from "#lyn/error";
import { ErrorBuilder } from "#lyn/error-builder";
import {
  errorForLog,
  createRequestLogger,
  logRequest,
  resolveRequestId,
  runWithRequestLog,
  type RequestLogger,
} from "#lyn/request-log";
import { createRouter, isUnderPrefix } from "#lyn/router";
import { IMPLICIT_METHOD, type LynSupportedMethods } from "#lyn/http-method";
import { forgetOnShutdownSignal, stopOnShutdownSignal } from "#lyn/shutdown";
import type {
  AnyMiddleware,
  AnyRoute,
  LynConfig,
  Middleware,
  ParamsSchema,
  PotentialAnySchema,
  QuerySchema,
  RouteHandler,
  Validation,
  ValidatedInput,
} from "#lyn/types";
import type { Server } from "bun";
import z from "zod";
import { version as VERSION } from "../package.json";

const DEFAULT_LYN_CONFIG: Pick<LynConfig, "start"> = {
  start: {
    hideLynLogo: false,
  },
};

const BUILT_IN_FEATURES = {
  database: databaseFeature,
  auth: authFeature,
  cors: corsFeature,
  rateLimit: rateLimitFeature,
  openapi: openapiFeature,
};

type ReservedPrefix = { prefix: string; owner: string };

const ANY_FREE_PORT = 0;
const LOOPBACK_HOST = "127.0.0.1";
const SERVER_IDLE_TIMEOUT_SECONDS = 30;
const WILDCARD_BIND_HOSTS = new Set(["0.0.0.0", "::"]);

const advertisedHost = (hostname: string) =>
  WILDCARD_BIND_HOSTS.has(hostname) ? LOOPBACK_HOST : hostname;

const formatHttpHost = (hostname: string) =>
  hostname.includes(":") ? `[${hostname}]` : hostname;

type ServerStatus = "stopped" | "starting" | "running";

const isDefined = <T>(value: T | undefined): value is T => value !== undefined;

type AppContext<TSchema, TAuth, TGuard> = DatabaseContext<TSchema> &
  AuthContext<TAuth> &
  GuardContext<TAuth, TGuard>;

/** With auth configured, middlewares see the session on routes declaring `auth`, `null` elsewhere. */
type MiddlewareAppContext<TSchema, TAuth> = DatabaseContext<TSchema> &
  AuthContext<TAuth> &
  ([TAuth] extends [LynAuthDefinition<any, any>] ? GuardContext<TAuth, "optional"> : {});

type AddedContext<TAdded> = TAdded extends object ? TAdded : {};

type RouteMethod<TSelf, TSchema, TAuth, TMiddlewareContext> = <
  const TPath extends string,
  TBodySchema extends PotentialAnySchema = undefined,
  TParamsSchema extends ParamsSchema = undefined,
  TQuerySchema extends QuerySchema = undefined,
  const TGuard extends GuardOf<TAuth, ValidatedInput<TBodySchema, TParamsSchema, TQuerySchema, TPath>> = undefined,
  TResponseSchema extends PotentialAnySchema = undefined
>(
  path: TPath,
  handler: RouteHandler<TBodySchema, TParamsSchema, TQuerySchema, AppContext<TSchema, TAuth, TGuard> & TMiddlewareContext, TPath, TResponseSchema>,
  validation?: Validation<TBodySchema, TParamsSchema, TQuerySchema, TGuard, TPath, TResponseSchema>
) => TSelf;

type BodilessRouteMethod<TSelf, TSchema, TAuth, TMiddlewareContext> = <
  const TPath extends string,
  TParamsSchema extends ParamsSchema = undefined,
  TQuerySchema extends QuerySchema = undefined,
  const TGuard extends GuardOf<TAuth, ValidatedInput<undefined, TParamsSchema, TQuerySchema, TPath>> = undefined,
  TResponseSchema extends PotentialAnySchema = undefined
>(
  path: TPath,
  handler: RouteHandler<undefined, TParamsSchema, TQuerySchema, AppContext<TSchema, TAuth, TGuard> & TMiddlewareContext, TPath, TResponseSchema>,
  validation?: Validation<undefined, TParamsSchema, TQuerySchema, TGuard, TPath, TResponseSchema>
) => TSelf;

type AuthNeedsDatabase<TAuth> = [TAuth] extends [undefined] ? {} : { database: object };

class Lyn<
  TEnvConfig extends EnvConfig = {},
  TSchema extends DatabaseSchema | undefined = undefined,
  TAuth extends LynAuthDefinition<any, any> | undefined = undefined,
  TMiddlewareContext extends object = {}
> {
  private router = createRouter();
  private server: Server<unknown> | null = null;
  private baseUrl: string | null = null;
  private status: ServerStatus = "stopped";
  private middlewares: readonly AnyMiddleware[] | undefined;
  private config: LynConfig<TEnvConfig, TSchema, TAuth>;
  private readonly features: (Feature & { name: string })[];
  private readonly reservedPrefixes: ReservedPrefix[];
  private readonly guards: RouteGuards | undefined;
  private readonly hasRequestGuards: boolean;
  private readonly appContext: Record<string, unknown>;
  private readonly allowedHosts: ReadonlySet<string>;
  private readonly maxBodyBytes: number;
  private readonly requestTimeoutMs: number;
  private readonly resolveClientIp: ClientIpResolver;
  private readonly securityHeaders: SecurityHeaders;
  public readonly env: LynEnv<TEnvConfig>;

  constructor(
    config: LynConfig<TEnvConfig, TSchema, TAuth> & AuthNeedsDatabase<TAuth> = {} as never
  ) {
    const featureSetups = Object.entries(BUILT_IN_FEATURES)
      .map(([name, defineFeature]) => {
        const setup = defineFeature(config);
        return setup && { name, ...setup };
      })
      .filter(isDefined);
    const [env, ...featureEnvs] = parseEnvs(
      { ...lynEnvConfig, ...config.env },
      ...featureSetups.map((setup) => setup.env ?? {})
    );
    this.env = env as LynEnv<TEnvConfig>;
    const builtInEnv: LynEnv = this.env;

    this.config = {
      ...DEFAULT_LYN_CONFIG,
      ...config,
    };
    this.allowedHosts = resolveAllowedHosts(
      this.config.server?.hostname ?? LOOPBACK_HOST,
      this.config.server?.allowedHosts
    );
    this.maxBodyBytes = resolveMaxBodyBytes(this.config.server?.maxBodyBytes);
    this.requestTimeoutMs = resolveRequestTimeoutMs(this.config.server?.requestTimeoutMs);
    this.resolveClientIp = createClientIpResolver(this.config.server?.clientIp);
    this.securityHeaders = securityHeadersFor(builtInEnv.nodeEnv);

    internalLogger.info("All environment variables are valid");

    this.appContext = {};
    this.features = featureSetups.map((setup, index) => {
      const feature = setup.create({
        app: this.env,
        own: featureEnvs[index] ?? {},
        context: this.appContext,
      });
      Object.assign(this.appContext, feature.context);
      return { name: setup.name, ...feature };
    });
    this.hasRequestGuards = this.features.some((feature) => feature.onRequest);
    const guardFeature = this.features.find((feature) => feature.authenticate);
    this.guards = guardFeature && {
      authenticate: guardFeature.authenticate!,
      authorize: guardFeature.authorize,
    };
    this.reservedPrefixes = this.features.flatMap((feature) =>
      (feature.reservedPrefixes ?? []).map((prefix) => ({ prefix, owner: feature.name }))
    );
    for (const route of this.features.flatMap((feature) => feature.routes ?? []))
      this.router.add(route);
  }

  /**
   * The Drizzle instance, typed from `database.schema`. Same instance as
   * `ctx.db` in handlers; use it in scripts, seeds and tests.
   */
  get db(): DatabaseOf<TSchema> {
    if (!("db" in this.appContext)) throw new Error(NO_DATABASE_MESSAGE);
    return this.appContext.db as DatabaseOf<TSchema>;
  }

  /**
   * The better-auth instance built from `auth`. Same instance as `ctx.auth`
   * in handlers; `app.auth.api` calls endpoints from scripts and tests.
   */
  get auth(): AuthOf<TAuth> {
    if (!("auth" in this.appContext)) throw new Error(NO_AUTH_MESSAGE);
    return this.appContext.auth as AuthOf<TAuth>;
  }

  readonly get: BodilessRouteMethod<this, TSchema, TAuth, TMiddlewareContext> = (path, handler, validation) =>
    this.register("GET", { path, handler, validation });

  readonly post: RouteMethod<this, TSchema, TAuth, TMiddlewareContext> = (path, handler, validation) =>
    this.register("POST", { path, handler, validation });

  readonly put: RouteMethod<this, TSchema, TAuth, TMiddlewareContext> = (path, handler, validation) =>
    this.register("PUT", { path, handler, validation });

  readonly patch: RouteMethod<this, TSchema, TAuth, TMiddlewareContext> = (path, handler, validation) =>
    this.register("PATCH", { path, handler, validation });

  readonly delete: RouteMethod<this, TSchema, TAuth, TMiddlewareContext> = (path, handler, validation) =>
    this.register("DELETE", { path, handler, validation });

  readonly use = <TAdded extends object | void = void>(
    middleware: Middleware<MiddlewareAppContext<TSchema, TAuth> & TMiddlewareContext, TAdded>
  ): Lyn<TEnvConfig, TSchema, TAuth, TMiddlewareContext & AddedContext<TAdded>> => {
    // A new array each time, so every route keeps the list it was declared with.
    this.middlewares = [...(this.middlewares ?? []), middleware];
    return this as never;
  };

  private register(method: LynSupportedMethods, route: Omit<AnyRoute, "method">): this {
    this.addRoute({ ...route, method, middlewares: this.middlewares });
    return this;
  }

  private addRoute(route: AnyRoute) {
    const reservedBy = this.reservedPrefixes.find(({ prefix }) => isUnderPrefix(route.path, prefix));
    if (reservedBy)
      throw new LynConfigError(
        `Route path ${route.path} is reserved: ${reservedBy.prefix} belongs to ${reservedBy.owner}`
      );
    if (route.validation?.auth !== undefined && !this.guards)
      throw new LynAuthError(
        `Route ${route.method} ${route.path} declares auth, but no auth is configured: pass auth to new Lyn()`
      );
    this.router.add(route);
    if (route.method === "GET") this.router.add(route, IMPLICIT_METHOD.HEAD);
    for (const feature of this.features) feature.onRoute?.(route);
  }

  private mapError = (error: unknown) => {
    for (const feature of this.features) {
      const mappedError = feature.mapError?.(error);
      if (mappedError) return mappedError;
    }
    return undefined;
  };

  /**
   * Runs a request through the app without a server. `ip` stands for the
   * client IP that `listen()` would resolve.
   */
  async handle(request: Request, client: Partial<ClientInfo> = {}): Promise<Response> {
    return this.dispatch(request, { ip: client.ip });
  }

  private rejectRequest = async (
    request: Request,
    client: ClientInfo,
    requestLogger: RequestLogger
  ) => {
    try {
      for (const feature of this.features) {
        const rejection = await feature.onRequest?.(request, client);
        if (rejection) return rejection;
      }
      return undefined;
    } catch (error: unknown) {
      if (isLynError(error)) return error;
      requestLogger.error(errorForLog(error), "Unhandled error before routing");
      return new InternalServerError();
    }
  };

  private isHostAllowed(request: Request) {
    return (
      this.server === null ||
      isRequestHostAllowed(request, this.allowedHosts)
    );
  }

  private route(
    request: Request,
    client: ClientInfo,
    pathname: string,
    requestId: string,
    requestLogger: RequestLogger
  ): Response | Promise<Response> {
    if (!this.isHostAllowed(request)) return invalidHostResponse(requestId, this.securityHeaders);
    if (!this.hasRequestGuards)
      return this.runRoute(request, client, pathname, requestId, requestLogger);

    return this.rejectRequest(request, client, requestLogger).then((rejection) =>
      rejection
        ? handleError(rejection, requestId, this.securityHeaders)
        : this.runRoute(request, client, pathname, requestId, requestLogger)
    );
  }

  private runRoute(
    request: Request,
    client: ClientInfo,
    pathname: string,
    requestId: string,
    requestLogger: RequestLogger
  ): Response | Promise<Response> {
    return runWithRequestLog(requestLogger, () =>
      handleRouteMatch({
        request,
        pathname,
        match: this.router.match(request.method, pathname),
        log: requestLogger,
        requestId,
        securityHeaders: this.securityHeaders,
        appContext: this.appContext,
        guards: this.guards,
        client,
        mapError: this.mapError,
        maxBodyBytes: this.maxBodyBytes,
        requestTimeoutMs: this.requestTimeoutMs,
      })
    );
  }

  private dispatch(
    incomingRequest: Request,
    client: ClientInfo
  ): Response | Promise<Response> {
    const request = withoutClientIpHeader(incomingRequest);
    const startedAt = performance.now();
    const requestId = resolveRequestId(request);
    const requestLogger = createRequestLogger(internalLogger, requestId);
    const pathname = pathnameOf(request.url);
    const finish = (routedResponse: Response) =>
      this.finishResponse(request, routedResponse, {
        requestLogger,
        pathname,
        startedAt,
      });

    const routed = this.route(request, client, pathname, requestId, requestLogger);
    return isPromiseLike(routed) ? routed.then(finish) : finish(routed);
  }

  private finishResponse(
    request: Request,
    routedResponse: Response,
    {
      requestLogger,
      pathname,
      startedAt,
    }: {
      requestLogger: RequestLogger;
      pathname: string;
      startedAt: number;
    }
  ): Response {
    const response = withoutForbiddenBody(
      request,
      this.features.reduce(
        (current, feature) => feature.onResponse?.(request, current) ?? current,
        routedResponse
      )
    );

    logRequest(requestLogger, {
      method: request.method,
      path: this.logPathOf(pathname),
      status: response.status,
      durationMs: performance.now() - startedAt,
    });
    return response;
  }

  private logPathOf(pathname: string): string {
    for (const feature of this.features) {
      const logPath = feature.logPath?.(pathname);
      if (logPath) return logPath;
    }
    return pathname;
  }

  async listen(port: number = ANY_FREE_PORT): Promise<this> {
    if (typeof Bun === "undefined")
      throw new Error("Lyn can only be used on Bun");
    if (this.status === "running")
      throw new Error(
        `Server is already running on ${this.url}. Call stop() before listening again.`
      );
    if (this.status === "starting")
      throw new Error("Server is already starting.");

    const hostname = this.config.server?.hostname ?? LOOPBACK_HOST;
    if (hostname.trim() === "")
      throw new LynConfigError("server.hostname must be a non-empty host");

    this.status = "starting";
    let startedCount = 0;
    try {
      for (const feature of this.features) {
        await feature.onStart?.();
        startedCount++;
      }
      this.server = Bun.serve({
        hostname,
        port,
        maxRequestBodySize: this.maxBodyBytes,
        fetch: (request, server) => {
          const resolveClientIp = this.resolveClientIp;
          return this.dispatch(request, {
            get ip() {
              return resolveClientIp(request, () => server.requestIP(request)?.address);
            },
          });
        },
        idleTimeout: SERVER_IDLE_TIMEOUT_SECONDS,
      });
    } catch (error) {
      await this.stopFeatures(this.features.slice(0, startedCount), (stopError) =>
        internalLogger.error(
          errorForLog(stopError),
          "Failed to stop a feature after a failed start"
        )
      );
      this.status = "stopped";
      throw error;
    }
    this.status = "running";

    if (!this.config.start?.hideLynLogo) {
      console.log(`
█████                            
░░███                             
 ░███        █████ ████ ████████  
 ░███       ░░███ ░███ ░░███░░███ 
 ░███        ░███ ░███  ░███ ░███ 
 ░███      █ ░███ ░███  ░███ ░███ 
 ███████████ ░░███████  ████ █████
░░░░░░░░░░░   ░░░░░███ ░░░░ ░░░░░ 
              ███ ░███            
             ░░██████             
              ░░░░░░      v${VERSION}        
              `);
    }

    internalLogger.info(`Server is running on port ${this.server.port}`);

    this.baseUrl = `http://${formatHttpHost(advertisedHost(hostname))}:${this.server.port}`;

    stopOnShutdownSignal(this);

    return this;
  }

  get url(): string {
    if (!this.server || !this.baseUrl) {
      throw new Error("Server is not running. Call listen() first.");
    }
    return this.baseUrl;
  }

  async stop() {
    forgetOnShutdownSignal(this);
    if (this.server) {
      await this.server.stop();
      this.server = null;
      this.baseUrl = null;
    }
    this.status = "stopped";
    await this.stopFeatures(this.features);
  }

  private async stopFeatures(
    features: readonly Feature[],
    onStopError: (error: unknown) => void = (error) => {
      throw error;
    }
  ) {
    for (const feature of [...features].reverse()) {
      try {
        await feature.onStop?.();
      } catch (error) {
        onStopError(error);
      }
    }
  }
}

export { ErrorBuilder, logger, Lyn, LynAuthError, LynConfigError, LynDatabaseError, LynEnvError, LynError, z };
