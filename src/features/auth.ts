import { UNSAFE_METHODS } from "#lyn/http-method";
import { HTTP_STATUS } from "#lyn/http-status";
import { ForbiddenError, LynError, NotFoundError, UnauthorizedError } from "#lyn/error";
import type { EnvConfig } from "#lyn/env";
import { resolveCorsConfig, type CorsConfig } from "#lyn/features/cors";
import type { Authenticate, Authorize, Feature, FeatureDefinition } from "#lyn/features/feature";
import type { Database, DatabaseSchema } from "#lyn/features/database";
import { internalLogger } from "#lyn/logger";
import { isStrictNodeEnv } from "#lyn/node-env";
import type { LynConfig } from "#lyn/types";
import { isUnderPrefix } from "#lyn/router";

export class LynAuthError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "LynAuthError";
  }
}

export type RoleGuard = { role: string };

type KeyOf<TInput, TSource extends string> = TInput extends { [Key in TSource]: infer TValues }
  ? keyof TValues & string
  : never;

/**
 * Where a permission guard reads the organization id: the session's
 * active organization, or a validated param, query field or body field.
 */
export type OrganizationSource<TInput = Record<string, Record<string, unknown>>> =
  | "active"
  | { param: KeyOf<TInput, "params"> }
  | { query: KeyOf<TInput, "query"> }
  | { body: KeyOf<TInput, "body"> };

export type PermissionGuard<TInput = Record<string, Record<string, unknown>>> = {
  /** Permissions the member's role must grant, e.g. `{ project: ["delete"] }`. */
  permission: Record<string, string[]>;
  organization: OrganizationSource<TInput>;
};

/** Guards a definition enables on top of `true` and `"optional"`. */
export type GuardKind = "role" | "permission";

export type AuthGuard = true | "optional" | RoleGuard | PermissionGuard;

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
    plugins?: { id: string }[];
  };
};

type SessionRecord = { user: { role?: string | null }; session: { activeOrganizationId?: string | null } };

export type AuthRuntime = {
  handler: (request: Request) => Promise<Response>;
  api: {
    getSession: (input: {
      headers: Headers;
      returnHeaders: true;
      query: { disableCookieCache: boolean };
    }) => Promise<{ headers: Headers | undefined; response: SessionRecord | null }>;
    hasPermission?: (input: {
      headers: Headers;
      body: { organizationId: string; permissions: Record<string, string[]> };
    }) => Promise<{ success: boolean }>;
  };
  $context: Promise<AuthRuntimeContext>;
};

export type AuthBuildInput = {
  database: Database;
  schema: DatabaseSchema;
  secret: string;
  /** From BETTER_AUTH_SECRETS, newest first, to rotate the secret. */
  secrets: { version: number; value: string }[] | undefined;
  /** Values of the variables the definition declared in `env`. */
  env: Record<string, unknown>;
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
export type LynAuthDefinition<
  TInstance extends AuthInstanceShape = AuthInstanceShape,
  TGuardKinds extends GuardKind = never
> = {
  readonly __instance?: TInstance;
  readonly __guardKinds?: { kinds: TGuardKinds };
  readonly basePath: string;
  readonly cookieDomain: string | undefined;
  /** Headers that carry an API key on guarded routes, stripped from requests to the auth endpoints; empty when keys don't open a session. */
  readonly apiKeyHeaders: readonly string[];
  /** Variables the definition needs, such as OAuth credentials. */
  readonly env: EnvConfig;
  readonly create: (input: AuthBuildInput) => AuthBuild;
};

type InstanceOf<TAuth> = TAuth extends LynAuthDefinition<infer TInstance, any> ? TInstance : never;
type GuardKindsOf<TAuth> = TAuth extends { __guardKinds?: { kinds: infer TKinds } } ? TKinds : never;
type SessionOf<TAuth> = InstanceOf<TAuth>["$Infer"]["Session"];

export const NO_AUTH_MESSAGE =
  "No auth configured: pass `auth: defineAuth({ ... })` to new Lyn() to use app.auth";

type AuthNotConfigured = { readonly [Key in typeof NO_AUTH_MESSAGE]: never };

export type AuthOf<TAuth> = [TAuth] extends [LynAuthDefinition<any, any>]
  ? InstanceOf<TAuth>
  : AuthNotConfigured;

export type AuthContext<TAuth> = [TAuth] extends [LynAuthDefinition<any, any>]
  ? { auth: InstanceOf<TAuth> }
  : {};

export type GuardOf<TAuth, TInput> = [TAuth] extends [LynAuthDefinition<any, any>]
  ?
      | true
      | "optional"
      | ("role" extends GuardKindsOf<TAuth> ? RoleGuard : never)
      | ("permission" extends GuardKindsOf<TAuth> ? PermissionGuard<TInput> : never)
      | undefined
  : undefined;

type SignedIn<TAuth> = { user: SessionOf<TAuth>["user"]; session: SessionOf<TAuth>["session"] };

export type GuardContext<TAuth, TGuard> = TGuard extends "optional"
  ? { user: SessionOf<TAuth>["user"] | null; session: SessionOf<TAuth>["session"] | null }
  : TGuard extends { permission: object }
    ? SignedIn<TAuth> & { organizationId: string }
    : TGuard extends true | RoleGuard
      ? SignedIn<TAuth>
      : {};

export const CLIENT_IP_HEADER = "x-lyn-client-ip";

const AUTH_ENV_CONFIG = {
  secret: { name: "BETTER_AUTH_SECRET", type: "string", minLength: 32 },
  url: { name: "BETTER_AUTH_URL", type: "url" },
  trustedOrigins: { name: "BETTER_AUTH_TRUSTED_ORIGINS", type: "string", optional: true },
  secrets: { name: "BETTER_AUTH_SECRETS", type: "string", optional: true },
} as const;

const MIN_SECRET_LENGTH = 32;

const PLACEHOLDER_SECRETS = [/better-auth-secret-1234/i, /change[-_ ]?me/i, /your[-_ ]?secret/i];
const LOOPBACK_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);
const SET_COOKIE_HEADER = "set-cookie";

const assertSecret = (secret: string, name: string) => {
  if (PLACEHOLDER_SECRETS.some((placeholder) => placeholder.test(secret)))
    throw new LynAuthError(`${name} is a placeholder: generate one with \`openssl rand -base64 32\``);
};

// better-auth reads BETTER_AUTH_SECRETS itself when `secrets` is not passed: Lyn parses and checks it first.
const parseSecrets = (value: string | undefined) => {
  if (value === undefined) return undefined;
  return value.split(",").map((entry) => {
    const separator = entry.indexOf(":");
    const version = Number(entry.slice(0, separator));
    const secret = entry.slice(separator + 1).trim();
    if (separator === -1 || !Number.isInteger(version) || version < 0)
      throw new LynAuthError("BETTER_AUTH_SECRETS: expected comma-separated <version>:<secret> entries, newest first");
    if (secret.length < MIN_SECRET_LENGTH)
      throw new LynAuthError(`BETTER_AUTH_SECRETS: version ${version} needs at least ${MIN_SECRET_LENGTH} characters`);
    assertSecret(secret, "BETTER_AUTH_SECRETS");
    return { version, value: secret };
  });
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

const assertServerConfig = (
  config: LynConfig<any, any, any>,
  cors: CorsConfig | undefined,
  strict: boolean
) => {
  if (strict && !config.server?.clientIp)
    throw new LynAuthError(
      'server.clientIp is required with auth outside development: set "socket" when clients connect directly, or the header your proxy sets'
    );
  if (!cors) return;
  if (cors.origin === "*")
    throw new LynAuthError('cors.origin "*" cannot be used with auth: list the allowed origins');
  if (!cors.credentials)
    throw new LynAuthError(
      "cors.credentials must be true with auth, or browsers won't send the session cookie"
    );
};

const warnAboutUntrustedCorsOrigins = (
  origins: CorsConfig["origin"] | undefined,
  isTrustedOrigin: (origin: string) => boolean
) => {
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

const forAuthEndpoints = (
  request: Request,
  ip: string | undefined,
  apiKeyHeaders: readonly string[]
) => {
  const headers = new Headers(request.headers);
  for (const name of apiKeyHeaders) headers.delete(name);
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
      // Role and permission checks must not trust a cached copy of the session.
      query: { disableCookieCache: typeof guard === "object" },
    });
    // A session from an API key comes back without headers.
    const cookies = headers?.getSetCookie() ?? [];
    for (const cookie of cookies) set.headers.append(SET_COOKIE_HEADER, cookie);

    const fail = (error: LynError) => {
      for (const cookie of cookies) error.headers.append(SET_COOKIE_HEADER, cookie);
      return error;
    };

    const isCookieWrite =
      UNSAFE_METHODS.has(request.method) &&
      hasCookie(request, context.authCookies.sessionToken.name);
    if (session && isCookieWrite && !isTrustedWriteOrigin(request, context, cookieDomain)) {
      if (guard === "optional") return NO_SESSION;
      throw fail(new ForbiddenError("CSRF", "Cross-origin request refused"));
    }
    if (session) return session;
    if (guard !== "optional") throw fail(new UnauthorizedError());
    return NO_SESSION;
  };

const NOT_A_MEMBER = "USER_IS_NOT_A_MEMBER_OF_THE_ORGANIZATION";

// A non-member gets the same 404 as a missing route: no oracle on organization ids.
const notFound = (request: Request) =>
  new NotFoundError(request.method, new URL(request.url).pathname);

const organizationIdOf = (
  source: OrganizationSource,
  session: SessionRecord,
  context: Record<string, unknown>
) => {
  if (source === "active") return session.session.activeOrganizationId;
  const [from, key] = Object.entries(source)[0] as ["param" | "query" | "body", string];
  const values = context[from === "param" ? "params" : from] as Record<string, unknown> | undefined;
  const id = values?.[key];
  return id === undefined || id === null ? undefined : String(id);
};

const rolesOf = (session: SessionRecord) =>
  (session.user.role ?? "").split(",").map((role) => role.trim());

const checkGuard = async (
  auth: AuthRuntime,
  request: Request,
  guard: RoleGuard | PermissionGuard,
  context: Record<string, unknown>
) => {
  const session = context as unknown as SessionRecord;
  if ("role" in guard) {
    if (!rolesOf(session).includes(guard.role)) throw new ForbiddenError();
    return {};
  }

  const organizationId = organizationIdOf(guard.organization, session, context);
  if (!organizationId) throw notFound(request);
  try {
    const { success } = await auth.api.hasPermission!({
      headers: request.headers,
      body: { organizationId, permissions: guard.permission },
    });
    if (!success) throw new ForbiddenError();
  } catch (error) {
    if (isApiError(error) && error.body?.code === NOT_A_MEMBER) throw notFound(request);
    throw error;
  }
  return { organizationId };
};

// `true` and "optional" are fully settled by authenticate.
const isRoleOrPermissionGuard = (guard: unknown): guard is RoleGuard | PermissionGuard =>
  typeof guard === "object" && guard !== null;

const createAuthorize =
  (auth: AuthRuntime): Authorize =>
  (request, guard, context) =>
    isRoleOrPermissionGuard(guard) ? checkGuard(auth, request, guard, context) : undefined;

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

const createAuthFeature = (
  corsOrigins: CorsConfig["origin"] | undefined,
  definition: LynAuthDefinition,
  build: AuthBuild
): Feature => {
  const auth = build.instance as AuthRuntime;
  const allRoutes = `${definition.basePath.replace(/\/$/, "")}/*`;
  const handler = ({ request, ip }: { request: Request; ip: string | undefined }) =>
    auth.handler(forAuthEndpoints(request, ip, definition.apiKeyHeaders));

  return {
    context: { auth: build.instance },
    reservedPrefixes: [definition.basePath],
    routes: [
      { method: "GET", path: allRoutes, handler },
      { method: "POST", path: allRoutes, handler },
    ],
    authenticate: createAuthenticate(auth, definition.cookieDomain),
    authorize: createAuthorize(auth),
    mapError: mapApiError,
    logPath: (pathname) => (isUnderPrefix(pathname, definition.basePath) ? allRoutes : undefined),
    onStart: async () => {
      const context = await auth.$context;
      assertPinnedOptions(context, build.pinned);
      warnAboutUntrustedCorsOrigins(corsOrigins, (origin) => context.isTrustedOrigin(origin));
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
    env: { ...definition.env, ...AUTH_ENV_CONFIG },
    create: ({ app, own, context }) => {
      const strict = isStrictNodeEnv(app.nodeEnv);
      const secret = own.secret as string;
      const baseURL = own.url as string;
      assertSecret(secret, "BETTER_AUTH_SECRET");
      const secrets = parseSecrets(own.secrets as string | undefined);
      assertBaseUrl(baseURL, strict);
      assertTrustedOrigins(
        parseOriginList(own.trustedOrigins as string | undefined),
        strict,
        "BETTER_AUTH_TRUSTED_ORIGINS"
      );
      const cors = config.cors && resolveCorsConfig(config.cors, app);
      assertServerConfig(config, cors, strict);

      const build = definition.create({
        database: context.db as Database,
        schema: database.schema,
        secret,
        secrets,
        baseURL,
        strict,
        env: own,
      });
      return createAuthFeature(cors?.origin, definition, build);
    },
  };
};
