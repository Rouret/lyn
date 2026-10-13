import { HTTP_STATUS } from "#lyn/http-status";
import { ForbiddenError, LynError, UnauthorizedError } from "#lyn/error";
import type { Feature, FeatureDefinition } from "#lyn/features/feature";
import type { Database, DatabaseSchema } from "#lyn/features/database";
import { internalLogger } from "#lyn/logger";
import type { LynConfig, SetDefinition } from "#lyn/types";

export class LynAuthError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "LynAuthError";
  }
}

export type AuthGuard = true | "optional";

type SessionData = { user: unknown; session: unknown };

export type AuthInstanceShape = {
  $Infer: { Session: SessionData };
};

type AuthRuntimeContext = {
  isTrustedOrigin: (url: string) => boolean;
  skipCSRFCheck: boolean;
  skipOriginCheck: boolean | string[];
  rateLimit: { enabled: boolean };
  authCookies: { sessionToken: { name: string } };
  options: {
    advanced?: {
      disableCSRFCheck?: boolean;
      disableOriginCheck?: boolean;
      useSecureCookies?: boolean;
      trustedProxyHeaders?: boolean;
      ipAddress?: { ipAddressHeaders?: string[] };
    };
  };
};

type AuthRuntime = {
  handler: (request: Request) => Promise<Response>;
  api: {
    getSession: (input: {
      headers: Headers;
      returnHeaders: true;
    }) => Promise<{ headers: Headers; response: SessionData | null }>;
  };
  $context: Promise<AuthRuntimeContext>;
};

export type AuthBuildInput = {
  database: Database;
  schema: DatabaseSchema;
  secret: string;
  baseURL: string;
  /** False in development, test and lyn-test: every other NODE_ENV is strict. */
  strict: boolean;
};

export type PinnedAuthOptions = {
  disableCSRFCheck: false;
  disableOriginCheck: false;
  useSecureCookies: boolean;
  ipAddressHeaders: string[];
};

export type AuthBuild = {
  instance: unknown;
  pinned: PinnedAuthOptions;
  drainEmails: () => Promise<void>;
};

/**
 * What `defineAuth()` from `@rouret/lyn/auth` returns. `__instance` only
 * carries the better-auth instance type.
 */
export type LynAuthDefinition<TInstance extends AuthInstanceShape = AuthInstanceShape> = {
  readonly __instance?: TInstance;
  readonly basePath: string;
  readonly cookieDomain: string | undefined;
  readonly create: (input: AuthBuildInput) => AuthBuild;
};

type InstanceOf<TAuth> = TAuth extends LynAuthDefinition<infer TInstance> ? TInstance : never;
type SessionOf<TAuth> = InstanceOf<TAuth>["$Infer"]["Session"];

export const NO_AUTH_MESSAGE =
  "No auth configured: pass `auth: defineAuth({ ... })` to new Lyn() to use app.auth";

type AuthNotConfigured = { readonly [Key in typeof NO_AUTH_MESSAGE]: never };

export type AuthOf<TAuth> = [TAuth] extends [LynAuthDefinition<any>]
  ? InstanceOf<TAuth>
  : AuthNotConfigured;

export type AuthContext<TAuth> = [TAuth] extends [LynAuthDefinition<any>]
  ? { auth: InstanceOf<TAuth> }
  : {};

export type GuardOf<TAuth> = [TAuth] extends [LynAuthDefinition<any>]
  ? AuthGuard | undefined
  : undefined;

export type GuardContext<TAuth, TGuard> = TGuard extends true
  ? { user: SessionOf<TAuth>["user"]; session: SessionOf<TAuth>["session"] }
  : TGuard extends "optional"
    ? {
        user: SessionOf<TAuth>["user"] | null;
        session: SessionOf<TAuth>["session"] | null;
      }
    : {};

export type Authenticate = (
  request: Request,
  guard: AuthGuard,
  set: SetDefinition
) => Promise<{ user: unknown; session: unknown }>;

const DEVELOPMENT_ENVS = new Set(["development", "test", "lyn-test"]);

export const CLIENT_IP_HEADER = "x-lyn-client-ip";

const AUTH_ENV_CONFIG = {
  secret: { name: "BETTER_AUTH_SECRET", type: "string", minLength: 32 },
  url: { name: "BETTER_AUTH_URL", type: "url" },
  trustedOrigins: { name: "BETTER_AUTH_TRUSTED_ORIGINS", type: "string", optional: true },
} as const;

const PLACEHOLDER_SECRETS = [/better-auth-secret-1234/i, /change[-_ ]?me/i, /your[-_ ]?secret/i];
const LOOPBACK_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);
const WRITE_METHODS = new Set(["POST", "PUT", "DELETE"]);
const SET_COOKIE_HEADER = "set-cookie";

const assertSecret = (secret: string) => {
  if (PLACEHOLDER_SECRETS.some((placeholder) => placeholder.test(secret)))
    throw new LynAuthError(
      "BETTER_AUTH_SECRET is a placeholder: generate one with `openssl rand -base64 32`"
    );
};

const assertBaseUrl = (url: string, strict: boolean) => {
  const { protocol, hostname } = new URL(url);
  if (strict && protocol !== "https:" && !LOOPBACK_HOSTS.has(hostname))
    throw new LynAuthError(
      "BETTER_AUTH_URL must use https outside development (NODE_ENV development, test or lyn-test)"
    );
};

export const assertTrustedOrigins = (origins: readonly string[], strict: boolean, source: string) => {
  for (const origin of origins) {
    if (origin.trim() === "*")
      throw new LynAuthError(`${source}: "*" would trust every origin, list them instead`);
    if (strict && origin.includes("*"))
      throw new LynAuthError(
        `${source}: wildcard origins (${origin}) are only allowed in development`
      );
  }
};

const parseOriginList = (value: string | undefined) =>
  (value ?? "").split(",").map((origin) => origin.trim()).filter(Boolean);

const assertServerConfig = (config: LynConfig<any, any, any>, strict: boolean) => {
  if (strict && !config.server?.clientIp)
    throw new LynAuthError(
      'server.clientIp is required with auth outside development: set "socket" when clients connect directly, or the header your proxy sets'
    );
  const { cors } = config;
  if (!cors) return;
  if (cors.origin === "*")
    throw new LynAuthError('cors.origin "*" cannot be used with auth: list the allowed origins');
  if (!cors.credentials)
    throw new LynAuthError(
      "cors.credentials must be true with auth, or browsers won't send the session cookie"
    );
};

const warnAboutUntrustedCorsOrigins = (
  config: LynConfig<any, any, any>,
  isTrustedOrigin: (origin: string) => boolean
) => {
  const origins = config.cors?.origin;
  if (!Array.isArray(origins)) return;
  for (const origin of origins.filter((origin) => !isTrustedOrigin(origin)))
    internalLogger.warn(
      { origin },
      "A cors.origin is not in auth trustedOrigins: sign-in from it will be refused"
    );
};

const isApiError = (
  error: unknown
): error is { status: string; statusCode: number; body?: { code?: string; message?: string }; headers?: Headers } =>
  error instanceof Error &&
  error.name === "APIError" &&
  "status" in error &&
  typeof error.status === "string" &&
  "statusCode" in error &&
  typeof error.statusCode === "number";

// better-auth throws APIError("FOUND") with a Location header to redirect.
const mapApiError = (error: unknown): LynError | Response | undefined => {
  if (!isApiError(error)) return undefined;
  if (error.status === "FOUND")
    return new Response(null, { status: HTTP_STATUS.FOUND, headers: error.headers });
  return new LynError(
    error.body?.code ?? error.status,
    error.statusCode,
    error.body?.message ?? error.status
  );
};

const withClientIp = (request: Request, ip: string | undefined) => {
  const headers = new Headers(request.headers);
  headers.delete(CLIENT_IP_HEADER);
  if (ip) headers.set(CLIENT_IP_HEADER, ip);
  return new Request(request, { headers });
};

const hasCookie = (request: Request, name: string) =>
  (request.headers.get("cookie") ?? "")
    .split(";")
    .some((cookie) => cookie.trim().startsWith(`${name}=`));

// better-auth checks Origin on its own endpoints only; guarded routes need the same rule.
const isTrustedWriteOrigin = (
  request: Request,
  context: AuthRuntimeContext,
  cookieDomain: string | undefined
) => {
  const origin = request.headers.get("origin");
  const fetchSite = request.headers.get("sec-fetch-site");
  if (origin === "null") return false;
  if (fetchSite === "same-origin") return true;
  if (origin) return context.isTrustedOrigin(origin);
  return fetchSite === null && cookieDomain === undefined;
};

const NO_SESSION = { user: null, session: null };

const createAuthenticate =
  (auth: AuthRuntime, cookieDomain: string | undefined): Authenticate =>
  async (request, guard, set) => {
    const context = await auth.$context;
    const { headers, response: session } = await auth.api.getSession({
      headers: request.headers,
      returnHeaders: true,
    });
    const cookies = headers.getSetCookie();
    for (const cookie of cookies) set.headers.append(SET_COOKIE_HEADER, cookie);

    const fail = (error: LynError) => {
      for (const cookie of cookies) error.headers.append(SET_COOKIE_HEADER, cookie);
      return error;
    };

    const isCookieWrite =
      WRITE_METHODS.has(request.method) &&
      hasCookie(request, context.authCookies.sessionToken.name);
    if (session && isCookieWrite && !isTrustedWriteOrigin(request, context, cookieDomain)) {
      if (guard === "optional") return NO_SESSION;
      throw fail(new ForbiddenError("CSRF", "Cross-origin request refused"));
    }
    if (session) return session;
    if (guard === true) throw fail(new UnauthorizedError());
    return NO_SESSION;
  };

const PINNED_CHECKS: [string, (context: AuthRuntimeContext, pinned: PinnedAuthOptions) => boolean][] = [
  ["advanced.disableCSRFCheck", (context) => !context.skipCSRFCheck && context.options.advanced?.disableCSRFCheck === false],
  ["advanced.disableOriginCheck", (context) => context.skipOriginCheck === false && context.options.advanced?.disableOriginCheck === false],
  ["rateLimit.enabled", (context) => context.rateLimit.enabled === true],
  ["advanced.useSecureCookies", (context, pinned) => context.options.advanced?.useSecureCookies === pinned.useSecureCookies],
  ["advanced.trustedProxyHeaders", (context) => !context.options.advanced?.trustedProxyHeaders],
  [
    "advanced.ipAddress.ipAddressHeaders",
    (context, pinned) =>
      context.options.advanced?.ipAddress?.ipAddressHeaders?.join() === pinned.ipAddressHeaders.join(),
  ],
];

// A plugin's init() can merge options back into better-auth's config.
const assertPinnedOptions = (context: AuthRuntimeContext, pinned: PinnedAuthOptions) => {
  const changed = PINNED_CHECKS.filter(([, isPinned]) => !isPinned(context, pinned)).map(
    ([name]) => name
  );
  if (changed.length > 0)
    throw new LynAuthError(
      `A plugin changed auth settings Lyn sets for security: ${changed.join(", ")}`
    );
};

const segmentsOf = (path: string) => path.split("/").filter(Boolean);

export const isUnderPrefix = (path: string, prefix: string) => {
  const prefixSegments = segmentsOf(prefix);
  const pathSegments = segmentsOf(path);
  return prefixSegments.every((segment, index) => pathSegments[index] === segment);
};

const createAuthFeature = (
  config: LynConfig<any, any, any>,
  definition: LynAuthDefinition,
  build: AuthBuild
): Feature => {
  const auth = build.instance as AuthRuntime;
  const allRoutes = `${definition.basePath.replace(/\/$/, "")}/*`;
  const handler = ({ request, ip }: { request: Request; ip: string | undefined }) =>
    auth.handler(withClientIp(request, ip));

  return {
    context: { auth: build.instance },
    reservedPrefixes: [definition.basePath],
    routes: [
      { method: "GET", path: allRoutes, handler },
      { method: "POST", path: allRoutes, handler },
    ],
    authenticate: createAuthenticate(auth, definition.cookieDomain),
    mapError: mapApiError,
    logPath: (pathname) => (isUnderPrefix(pathname, definition.basePath) ? allRoutes : undefined),
    onStart: async () => {
      const context = await auth.$context;
      assertPinnedOptions(context, build.pinned);
      warnAboutUntrustedCorsOrigins(config, (origin) => context.isTrustedOrigin(origin));
    },
    onStop: build.drainEmails,
  };
};

export const authFeature: FeatureDefinition = (config) => {
  const { auth: definition, database } = config as LynConfig<any, any, LynAuthDefinition>;
  if (!definition) return undefined;
  if (!database)
    throw new LynAuthError("auth needs a database: pass `database: { schema }` to new Lyn()");

  return {
    env: AUTH_ENV_CONFIG,
    create: ({ app, own, context }) => {
      const strict = !DEVELOPMENT_ENVS.has(app.nodeEnv);
      const secret = own.secret as string;
      const baseURL = own.url as string;
      assertSecret(secret);
      assertBaseUrl(baseURL, strict);
      assertTrustedOrigins(
        parseOriginList(own.trustedOrigins as string | undefined),
        strict,
        "BETTER_AUTH_TRUSTED_ORIGINS"
      );
      assertServerConfig(config, strict);

      const build = definition.create({
        database: context.db as Database,
        schema: database.schema,
        secret,
        baseURL,
        strict,
      });
      return createAuthFeature(config, definition, build);
    },
  };
};
