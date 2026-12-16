import type { ClientIpConfig } from "#lyn/client-ip";
import type { EnvConfig, LynEnv } from "#lyn/env";
import type { CorsOption } from "#lyn/features/cors";
import type { DatabaseConfig, DatabaseSchema } from "#lyn/features/database";
import type { AuthGuard, LynAuthDefinition } from "#lyn/features/auth";
import type { OpenApiConfig } from "#lyn/features/openapi";
import type { RateLimitConfig } from "#lyn/features/rate-limit";
import type { LynSupportedMethods } from "#lyn/http-method";

import z, { ZodType } from "zod";

/* Core */

export type LynConfig<
  TEnvConfig extends EnvConfig = {},
  TSchema extends DatabaseSchema | undefined = undefined,
  TAuth extends LynAuthDefinition<any, any> | undefined = undefined
> = {
  /**
   * Environment variables to load and check at startup, in addition to
   * NODE_ENV. Parsed values are typed on `app.env`.
   * @example
   * new Lyn({ env: { port: { name: "PORT", type: "number" } } }).env.port // number
   */
  env?: TEnvConfig;
  /**
   * Cross-origin requests from browsers. Disabled when omitted: no CORS
   * header is sent and only same-origin pages can call the API. A function
   * receives the parsed `app.env` and is called once, when the app is
   * built, never per request.
   * @example
   * new Lyn({ cors: { origin: ["https://app.example.com"], credentials: true } })
   */
  cors?: CorsOption<LynEnv<TEnvConfig>>;
  /**
   * Postgres through Drizzle. `ctx.db` and `app.db` are the Drizzle instance,
   * typed from `schema`. The connection is checked by `listen()` and closed
   * by `stop()`.
   * @example
   * import * as schema from "./db/schema";
   * new Lyn({ database: { schema } }) // reads DATABASE_URL
   */
  database?: DatabaseConfig<TSchema, LynEnv<TEnvConfig>>;
  /**
   * Sign-up, sign-in and sessions through better-auth, on the database.
   * Needs `database`. Routes opt in with `{ auth: true }` or
   * `{ auth: "optional" }`; `ctx.auth` and `app.auth` are the better-auth
   * instance.
   * @example
   * import { defineAuth } from "@rouret/lyn/auth";
   * new Lyn({ database: { schema }, auth: defineAuth({ emailAndPassword: true }) })
   */
  auth?: TAuth;
  /**
   * Limits how many requests each client may send per window, in memory
   * and per process. Over the limit: `429 TOO_MANY_REQUESTS`. Disabled when
   * omitted.
   * @example
   * new Lyn({ rateLimit: { max: 100, windowMs: 60_000 } })
   */
  rateLimit?: RateLimitConfig;
  /**
   * Serves an OpenAPI 3.1 document describing every route, built from
   * their paths and zod schemas. Disabled when omitted.
   * @example
   * new Lyn({ openapi: { info: { title: "Shop", version: "1.0.0" } } }) // GET /openapi.json
   */
  openapi?: OpenApiConfig;
  start?: {
    /**
     * Remove the beautiful ascii art logo when the server starts
     */
    hideLynLogo?: boolean;
  };
  /**
   * How `listen()` exposes the process. Omitted, the server accepts
   * connections from this machine only.
   */
  server?: {
    /**
     * Interface to bind. `"0.0.0.0"` accepts connections from the network.
     * @default "127.0.0.1"
     */
    hostname?: string;
    /**
     * Hostnames accepted in the `Host` header while `listen()` is serving.
     * The bind address is included too, unless it is `0.0.0.0` or `::`.
     * Defaults to `127.0.0.1`, `localhost` and `::1`.
     */
    allowedHosts?: string[];
    /**
     * Maximum accepted JSON body, in bytes. A larger body is rejected
     * before it is parsed.
     * @default 1048576
     */
    maxBodyBytes?: number;
    /**
     * Maximum time a request may take, in milliseconds, including reading
     * the body and running the handler. The response is
     * `408 REQUEST_TIMEOUT` after that, and `ctx.signal` is aborted so the
     * handler can stop its work.
     * @default 30000
     */
    requestTimeoutMs?: number;
    /**
     * Where the client IP comes from (`ctx.ip`, the rate limit key). Behind
     * a proxy, the socket IP is the proxy's: name the header it sets, and
     * for `x-forwarded-for` how many proxies are in front of the app.
     * @default "socket"
     * @example
     * new Lyn({ server: { clientIp: { header: "x-forwarded-for", hops: 1 } } })
     */
    clientIp?: ClientIpConfig;
  };
};

export type SetDefinition = {
  headers: Headers;
  status: number;
};

export type AnySchema = ZodType<any, any, any>;
export type PotentialAnySchema = AnySchema | undefined;

/** The validated inputs of a request, as role and permission guards see them. */
export type ValidatedInput<
  TBodySchema extends PotentialAnySchema,
  TParamsSchema extends ParamsSchema,
  TQuerySchema extends QuerySchema,
  TPath extends string = string
> = BodyContext<TBodySchema> & ParamsContext<TParamsSchema, TPath> & QueryContext<TQuerySchema>;

export type BodyContext<TSchema extends PotentialAnySchema> =
  TSchema extends AnySchema
    ? {
        body: z.infer<TSchema>;
      }
    : {};

type ParamPrimitive = z.ZodString | z.ZodStringFormat | z.ZodNumber | z.ZodEnum;
type QueryScalar = ParamPrimitive | z.ZodBoolean;
type QueryValue = QueryScalar | z.ZodArray<QueryScalar>;
type QueryPrimitive = QueryValue | z.ZodOptional<QueryValue> | z.ZodDefault<QueryValue>;

export type ParamsSchema = z.ZodObject<Record<string, ParamPrimitive>> | undefined;
export type QuerySchema =
  | z.ZodObject<Record<string, QueryPrimitive>>
  | undefined;

export type QueryContext<TSchema extends QuerySchema> =
  TSchema extends NonNullable<QuerySchema>
    ? {
        query: z.infer<TSchema>;
      }
    : {};

type PathParamName<TPath extends string> = TPath extends `${string}/:${infer TRest}`
  ? TRest extends `${infer TName}/${infer TTail}`
    ? TName | PathParamName<`/${TTail}`>
    : TRest
  : never;

/** The `:name` segments of a path, as raw strings: `PathParams<"/orgs/:org">` is `{ org: string }`. */
type PathParams<TPath extends string> = string extends TPath
  ? Record<string, string>
  : { [TName in PathParamName<TPath>]: string };

/** Rejects, through a missing property, params schema keys that are not `:name` segments of the path. */
type PathParamsCheck<TPath extends string, TSchema> = string extends TPath
  ? unknown
  : TSchema extends z.ZodObject<infer TShape>
    ? [Exclude<keyof TShape, PathParamName<TPath>>] extends [never]
      ? unknown
      : { keysNotInPath: Exclude<keyof TShape, PathParamName<TPath>> }
    : unknown;

export type ParamsContext<TSchema extends ParamsSchema, TPath extends string = string> =
  TSchema extends NonNullable<ParamsSchema>
    ? {
        params: z.infer<TSchema>;
      }
    : {
        params: PathParams<TPath>;
      };

export type Context<
  TBodySchema extends PotentialAnySchema,
  TParamsSchema extends ParamsSchema,
  TQuerySchema extends QuerySchema,
  TAppContext = {},
  TPath extends string = string
> = BodyContext<TBodySchema> &
  QueryContext<TQuerySchema> &
  ParamsContext<TParamsSchema, TPath> &
  TAppContext &
  RequestContext;

/** What every handler and middleware receives about the request. */
export type RequestContext = {
  request: Request;
  set: SetDefinition;
  /**
   * Aborted when the request times out or the client disconnects. Pass it
   * to `fetch` or check `signal.aborted` to stop work nobody will receive.
   */
  signal: AbortSignal;
  /**
   * Client IP, from `server.clientIp`. `undefined` when `handle()` runs
   * without `{ ip }`.
   */
  ip: string | undefined;
};

/**
 * Runs before validation on the routes declared after it. A returned object
 * is merged into their context, a returned `Response` answers the request.
 */
export type Middleware<TContext, TAdded> = (
  ctx: TContext & RequestContext
) => TAdded | Response | Promise<TAdded | Response>;

export type AnyMiddleware = Middleware<any, unknown>;

export type Validation<
  TBodySchema extends PotentialAnySchema = undefined,
  TParamsSchema extends ParamsSchema = undefined,
  TQuerySchema extends QuerySchema = undefined,
  TGuard extends AuthGuard | undefined = undefined,
  TPath extends string = string,
  TResponseSchema extends PotentialAnySchema = undefined
> = {
  body?: TBodySchema;
  params?: TParamsSchema & NoInfer<PathParamsCheck<TPath, TParamsSchema>>;
  query?: TQuerySchema;
  /**
   * `true`: `401` without a session, `ctx.user` and `ctx.session` are set.
   * `"optional"`: they are `null` without a session.
   * `{ role }` (admin): `403` without the role.
   * `{ permission, organization }`: `404` for non-members, `403` without the permission.
   */
  auth?: TGuard;
  /**
   * The handler's return value is parsed with it before it is sent: keys an
   * object schema does not declare are stripped. A value it rejects answers
   * `500 INTERNAL_SERVER_ERROR`. A returned `Response` is sent as is.
   */
  response?: TResponseSchema;
};
export type RouteHandlerBodyResponse = string | number | boolean | object | null | void;

type ValidatedResponse<TSchema extends AnySchema> = z.input<TSchema> | Response;

export type HandlerResponse<TResponseSchema extends PotentialAnySchema> =
  TResponseSchema extends AnySchema
    ? ValidatedResponse<TResponseSchema> | Promise<ValidatedResponse<TResponseSchema>>
    : RouteHandlerBodyResponse;

export type RouteHandler<
  TBodySchema extends PotentialAnySchema = undefined,
  TParamsSchema extends ParamsSchema = undefined,
  TQuerySchema extends QuerySchema = undefined,
  TAppContext = {},
  TPath extends string = string,
  TResponseSchema extends PotentialAnySchema = undefined
> = (
  ctx: Context<TBodySchema, TParamsSchema, TQuerySchema, TAppContext, TPath>
) => HandlerResponse<TResponseSchema>;

export type RoutePath = string;
export type Route<
  TBodySchema extends PotentialAnySchema = undefined,
  TParamsSchema extends ParamsSchema = undefined,
  TQuerySchema extends QuerySchema = undefined,
  TAppContext = {},
  TPath extends string = string,
  TResponseSchema extends PotentialAnySchema = undefined
> = {
  path: TPath;
  handler: RouteHandler<TBodySchema, TParamsSchema, TQuerySchema, TAppContext, TPath, TResponseSchema>;
  validation?: Validation<TBodySchema, TParamsSchema, TQuerySchema, AuthGuard | undefined, TPath, TResponseSchema>;
  method: LynSupportedMethods;
  /** The app's middlewares when the route was declared; feature routes have none. */
  middlewares?: readonly AnyMiddleware[];
};

export type AnyRoute = Route<any, any, any, any, any, any>;
