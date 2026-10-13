import {
  assertTrustedOrigins,
  CLIENT_IP_HEADER,
  LynAuthError,
  type AuthBuildInput,
  type LynAuthDefinition,
  type PinnedAuthOptions,
} from "#lyn/features/auth";
import { internalLogger } from "#lyn/logger";
import { currentRequestLog, errorForLog } from "#lyn/request-log";
import { betterAuth, type BetterAuthOptions, type BetterAuthPlugin } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { createAuthMiddleware } from "better-auth/api";
import { getAuthTables, type BetterAuthDBSchema } from "better-auth/db";
import { getTableColumns, is, Table } from "drizzle-orm";

export { APIError, createAuthMiddleware } from "better-auth/api";
export * from "better-auth/plugins";
export type { BetterAuthPlugin } from "better-auth";

export type AuthEmailKind = "verify-email" | "reset-password" | "change-email" | "delete-account";

export type AuthEmail = {
  kind: AuthEmailKind;
  to: string;
  /** Without line breaks. */
  subject: string;
  text: string;
  /** Every interpolated value is escaped. */
  html: string;
  url: string;
};

type AdditionalFields = NonNullable<NonNullable<BetterAuthOptions["user"]>["additionalFields"]>;

export type AuthConfig = {
  /** Shown in emails. @default "Lyn app" */
  appName?: string;
  /** Where better-auth's endpoints are mounted. @default "/api/auth" */
  basePath?: string;
  /**
   * Cookie name prefix. Give each app its own when several run on
   * localhost (cookies ignore ports). Changing it signs everyone out.
   * @default "lyn"
   */
  cookiePrefix?: string;
  emailAndPassword?:
    | true
    | {
        /** @default true */
        requireEmailVerification?: boolean;
        /** @default 12 */
        minPasswordLength?: number;
        /** @default 128 */
        maxPasswordLength?: number;
        /** Sign in right after sign-up, when verification is not required. @default true */
        autoSignIn?: boolean;
      };
  emailVerification?: {
    /** @default true */
    autoSignInAfterVerification?: boolean;
    /** @default requireEmailVerification */
    sendOnSignUp?: boolean;
  };
  /**
   * Origins trusted for callbacks, redirects and cookie-authenticated
   * writes, on top of BETTER_AUTH_URL. Exact origins and app schemes
   * (`myapp://`); wildcard patterns only in development. `"*"` is refused.
   */
  trustedOrigins?: string[];
  /** Where better-auth redirects on an error (a trusted origin). */
  errorURL?: string;
  session?: {
    /** Seconds. @default 7 days */
    expiresIn?: number;
    /** Seconds before an active session is extended. @default 1 day */
    updateAge?: number;
    /** Seconds a session counts as fresh for sensitive actions. @default 1 hour */
    freshAge?: number;
    /**
     * Seconds the session is cached in an encrypted cookie. While cached, a
     * revocation or password reset takes up to this long to apply.
     * @default 0
     */
    cacheSeconds?: number;
    additionalFields?: AdditionalFields;
  };
  user?: {
    /** Extra columns on the user table, typed on `ctx.user`. */
    additionalFields?: AdditionalFields;
    /** @default false */
    allowEmailChange?: boolean;
    /** @default false */
    allowDeletion?: boolean;
  };
  /** better-auth plugins, used as given: Lyn sets no defaults for them. */
  plugins?: readonly BetterAuthPlugin[];
  email?: {
    /**
     * Sends an auth email. Called in the background: the response does not
     * wait for it, and `stop()` waits up to 10 s for pending emails.
     * Without it, emails are logged in development and refused elsewhere.
     */
    send: (message: AuthEmail) => Promise<void>;
  };
  hooks?: BetterAuthOptions["hooks"];
  databaseHooks?: BetterAuthOptions["databaseHooks"];
  /** Log sign-up, sign-in, sign-out, password reset and revocations, with ids only. @default true */
  auditLog?: boolean;
  /**
   * Share the session cookie with subdomains. Cookie-authenticated writes
   * without an `Origin` header are then refused.
   */
  cookieDomain?: string;
};

type FieldsOf<TSection> = TSection extends { additionalFields: infer TFields } ? TFields : {};

type CompiledOptions<TConfig extends AuthConfig> = {
  database: ReturnType<typeof drizzleAdapter>;
  plugins: TConfig["plugins"] extends readonly BetterAuthPlugin[] ? [...TConfig["plugins"]] : [];
  user: { additionalFields: FieldsOf<TConfig["user"]> };
  session: { additionalFields: FieldsOf<TConfig["session"]> };
};

export type AuthInstance<TConfig extends AuthConfig> = ReturnType<
  typeof betterAuth<CompiledOptions<TConfig>>
>;

export type AuthDefinition<TConfig extends AuthConfig> = LynAuthDefinition<AuthInstance<TConfig>> & {
  /** The tables better-auth writes, for `lyn auth generate`. */
  readonly tables: () => BetterAuthDBSchema;
};

const DEFAULT_BASE_PATH = "/api/auth";
const DEFAULT_COOKIE_PREFIX = "lyn";
const DEFAULT_APP_NAME = "Lyn app";
const DEFAULT_MIN_PASSWORD_LENGTH = 12;
const DEFAULT_MAX_PASSWORD_LENGTH = 128;
const FRESH_AGE_SECONDS = 60 * 60;
const RESET_PASSWORD_TOKEN_SECONDS = 30 * 60;
const EMAIL_DRAIN_TIMEOUT_MS = 10_000;
const SUPPORTED_AUTH_METHODS = new Set(["GET", "POST"]);

// OWASP baseline for argon2id: 19 MiB, 2 iterations.
const PASSWORD_HASH = { algorithm: "argon2id", memoryCost: 19_456, timeCost: 2 } as const;

const RATE_LIMIT = {
  enabled: true,
  window: 10,
  max: 100,
  customRules: {
    "/sign-in/*": { window: 60, max: 5 },
    "/sign-up/*": { window: 60, max: 3 },
    "/request-password-reset": { window: 60, max: 3 },
    "/send-verification-email": { window: 60, max: 3 },
  },
};

const AUDITED_ENDPOINTS: Record<string, string> = {
  "/sign-up/email": "auth.signUp",
  "/sign-in/email": "auth.signIn",
  "/sign-out": "auth.signOut",
  "/reset-password": "auth.passwordReset",
  "/revoke-session": "auth.sessionRevoked",
  "/revoke-sessions": "auth.sessionRevoked",
  "/revoke-other-sessions": "auth.sessionRevoked",
};

const EMAIL_TEMPLATES: Record<
  AuthEmailKind,
  (appName: string) => { subject: string; intro: string; action: string }
> = {
  "verify-email": (appName) => ({
    subject: `Verify your email for ${appName}`,
    intro: `Confirm your email address to finish signing up to ${appName}.`,
    action: "Verify my email",
  }),
  "reset-password": (appName) => ({
    subject: `Reset your ${appName} password`,
    intro: `Someone asked to reset the password of your ${appName} account. The link expires in 30 minutes.`,
    action: "Choose a new password",
  }),
  "change-email": (appName) => ({
    subject: `Confirm the email change for ${appName}`,
    intro: `Someone asked to change the email address of your ${appName} account.`,
    action: "Confirm the change",
  }),
  "delete-account": (appName) => ({
    subject: `Confirm the deletion of your ${appName} account`,
    intro: `Someone asked to delete your ${appName} account. This cannot be undone.`,
    action: "Delete my account",
  }),
};

const IGNORE_NOTICE = "If you did not ask for this, ignore this email.";

const assertHttpLink = (url: string) => {
  const { protocol } = new URL(url);
  if (protocol !== "https:" && protocol !== "http:")
    throw new LynAuthError("Auth emails only link to http(s) URLs");
};

export const renderAuthEmail = (
  kind: AuthEmailKind,
  { appName, to, url }: { appName: string; to: string; url: string }
): AuthEmail => {
  assertHttpLink(url);
  const { subject, intro, action } = EMAIL_TEMPLATES[kind](appName);
  const escape = Bun.escapeHTML;
  return {
    kind,
    to,
    subject: subject.replace(/[\r\n]+/g, " "),
    text: `${intro}\n\n${action}: ${url}\n\n${IGNORE_NOTICE}`,
    html: `<p>${escape(intro)}</p><p><a href="${escape(url)}">${escape(action)}</a></p><p>${escape(IGNORE_NOTICE)}</p>`,
    url,
  };
};

const authLog = () => currentRequestLog() ?? internalLogger;

const createEmailQueue = (config: AuthConfig, appName: string) => {
  const pending = new Set<Promise<unknown>>();

  const track = (work: Promise<unknown>) => {
    const tracked = work
      .catch((error) => internalLogger.error(errorForLog(error), "Auth background task failed"))
      .finally(() => pending.delete(tracked));
    pending.add(tracked);
  };

  const deliver = (email: AuthEmail) => {
    if (config.email) return config.email.send(email);
    authLog().info(
      { kind: email.kind, to: email.to, url: email.url },
      "Auth email (no email.send configured, logged instead)"
    );
    return Promise.resolve();
  };

  const send = async (kind: AuthEmailKind, to: string, url: string) => {
    track(deliver(renderAuthEmail(kind, { appName, to, url })));
  };

  const drain = async () => {
    await Promise.race([Promise.allSettled([...pending]), Bun.sleep(EMAIL_DRAIN_TIMEOUT_MS)]);
    if (pending.size > 0)
      internalLogger.warn({ dropped: pending.size }, "Auth emails still pending at stop() were dropped");
  };

  return { track, send, drain };
};

type EmailQueue = ReturnType<typeof createEmailQueue>;

const auditPlugin = {
  id: "lyn-audit",
  hooks: {
    after: [
      {
        matcher: (context: { path?: string }) => context.path !== undefined && context.path in AUDITED_ENDPOINTS,
        handler: createAuthMiddleware(async (context) => {
          const event = AUDITED_ENDPOINTS[context.path]!;
          const returned = context.context.returned;
          if (returned instanceof Error) {
            const code = "body" in returned ? (returned.body as { code?: string })?.code : undefined;
            if (event === "auth.signIn")
              authLog().warn({ event: "auth.signIn.failed", method: "email", code }, "Sign-in failed");
            return;
          }
          const userId = context.context.newSession?.user.id ?? context.context.session?.user.id;
          authLog().info({ event, userId }, event);
        }),
      },
    ],
  },
} satisfies BetterAuthPlugin;

const emailAndPasswordSettings = (config: AuthConfig) =>
  config.emailAndPassword === true ? {} : config.emailAndPassword;

const compileOptions = (
  config: AuthConfig,
  { secret, baseURL, strict }: Omit<AuthBuildInput, "database" | "schema">,
  emails: EmailQueue,
  pinned: PinnedAuthOptions
): BetterAuthOptions => {
  const emailAndPassword = emailAndPasswordSettings(config);
  const requireEmailVerification = emailAndPassword?.requireEmailVerification ?? true;
  const { session, user } = config;

  return {
    appName: config.appName ?? DEFAULT_APP_NAME,
    basePath: config.basePath ?? DEFAULT_BASE_PATH,
    secret,
    baseURL,
    trustedOrigins: config.trustedOrigins,
    telemetry: { enabled: false },
    logger: {
      level: "info",
      log: (level, message) => internalLogger[level](message),
    },
    emailAndPassword: emailAndPassword && {
      enabled: true,
      requireEmailVerification,
      minPasswordLength: emailAndPassword.minPasswordLength ?? DEFAULT_MIN_PASSWORD_LENGTH,
      maxPasswordLength: emailAndPassword.maxPasswordLength ?? DEFAULT_MAX_PASSWORD_LENGTH,
      autoSignIn: emailAndPassword.autoSignIn,
      revokeSessionsOnPasswordReset: true,
      resetPasswordTokenExpiresIn: RESET_PASSWORD_TOKEN_SECONDS,
      sendResetPassword: ({ user, url }) => emails.send("reset-password", user.email, url),
      password: {
        hash: (password) => Bun.password.hash(password, PASSWORD_HASH),
        verify: ({ hash, password }) => Bun.password.verify(password, hash),
      },
    },
    emailVerification: {
      sendVerificationEmail: ({ user, url }) => emails.send("verify-email", user.email, url),
      sendOnSignUp: config.emailVerification?.sendOnSignUp ?? requireEmailVerification,
      autoSignInAfterVerification: config.emailVerification?.autoSignInAfterVerification ?? true,
    },
    session: {
      expiresIn: session?.expiresIn,
      updateAge: session?.updateAge,
      freshAge: session?.freshAge ?? FRESH_AGE_SECONDS,
      cookieCache: session?.cacheSeconds
        ? { enabled: true, maxAge: session.cacheSeconds, strategy: "jwe" }
        : undefined,
      additionalFields: session?.additionalFields,
    },
    user: {
      additionalFields: user?.additionalFields,
      changeEmail: {
        enabled: user?.allowEmailChange ?? false,
        sendChangeEmailConfirmation: ({ user, url }) => emails.send("change-email", user.email, url),
      },
      deleteUser: {
        enabled: user?.allowDeletion ?? false,
        sendDeleteAccountVerification: ({ user, url }) =>
          emails.send("delete-account", user.email, url),
      },
    },
    account: { encryptOAuthTokens: true },
    rateLimit: RATE_LIMIT,
    onAPIError: config.errorURL ? { errorURL: config.errorURL } : undefined,
    plugins: [...(config.plugins ?? []), ...(config.auditLog === false ? [] : [auditPlugin])],
    hooks: config.hooks,
    databaseHooks: config.databaseHooks,
    advanced: {
      disableCSRFCheck: pinned.disableCSRFCheck,
      disableOriginCheck: pinned.disableOriginCheck,
      useSecureCookies: pinned.useSecureCookies,
      cookiePrefix: config.cookiePrefix ?? DEFAULT_COOKIE_PREFIX,
      defaultCookieAttributes: { httpOnly: true, sameSite: "lax" },
      crossSubDomainCookies: config.cookieDomain
        ? { enabled: true, domain: config.cookieDomain }
        : undefined,
      ipAddress: { ipAddressHeaders: pinned.ipAddressHeaders },
      database: { generateId: "uuid" },
      backgroundTasks: { handler: emails.track },
    },
  };
};

const pinnedOptions = (baseURL: string, strict: boolean): PinnedAuthOptions => ({
  disableCSRFCheck: false,
  disableOriginCheck: false,
  useSecureCookies: strict || new URL(baseURL).protocol === "https:",
  ipAddressHeaders: [CLIENT_IP_HEADER],
});

const columnNamesOf = (table: BetterAuthDBSchema[string]) => [
  "id",
  ...Object.entries(table.fields).map(([key, field]) => field.fieldName ?? key),
];

// The Drizzle adapter addresses each table by its export name and each column by its property name.
const findMissingSchema = (options: BetterAuthOptions, schema: Record<string, unknown>) =>
  Object.values(getAuthTables(options))
    .filter((table) => !table.disableMigrations)
    .flatMap((table) => {
      const drizzleTable = schema[table.modelName];
      if (!is(drizzleTable, Table)) return [table.modelName];
      const columns = getTableColumns(drizzleTable);
      return columnNamesOf(table)
        .filter((column) => !(column in columns))
        .map((column) => `${table.modelName}.${column}`);
    });

const assertSupportedMethods = (api: Record<string, unknown>) => {
  for (const [name, endpoint] of Object.entries(api)) {
    const method = (endpoint as { options?: { method?: string | string[] } }).options?.method;
    const unsupported = [method ?? []].flat().filter((verb) => !SUPPORTED_AUTH_METHODS.has(verb));
    if (unsupported.length > 0)
      throw new LynAuthError(
        `Auth endpoint ${name} uses ${unsupported.join(", ")}: Lyn mounts GET and POST only`
      );
  }
};

const assertEmailSettings = (config: AuthConfig, strict: boolean) => {
  if (strict && config.emailAndPassword && !config.email)
    throw new LynAuthError(
      "auth email.send is required outside development: email and password sign-in sends verification and reset emails"
    );
  const settings = emailAndPasswordSettings(config);
  if (settings?.requireEmailVerification === false && settings.autoSignIn !== false)
    internalLogger.warn(
      "auth: requireEmailVerification false with autoSignIn reveals which emails have an account at sign-up"
    );
};

const assertBasePath = (basePath: string) => {
  if (!basePath.startsWith("/") || basePath.split("/").filter(Boolean).length === 0)
    throw new LynAuthError(`auth basePath must be a path below "/": ${basePath}`);
};

const NO_EMAILS: EmailQueue = { track: () => {}, send: async () => {}, drain: async () => {} };

/**
 * Declares the app's sign-in methods. Pass the result to `new Lyn({ auth })`;
 * Lyn builds better-auth from it with its database, environment and secure
 * defaults. Pure: safe to import from `lyn auth generate`.
 */
export const defineAuth = <const TConfig extends AuthConfig>(
  config: TConfig
): AuthDefinition<TConfig> => {
  const basePath = config.basePath ?? DEFAULT_BASE_PATH;
  assertBasePath(basePath);

  return {
    basePath,
    cookieDomain: config.cookieDomain,
    tables: () =>
      getAuthTables(
        compileOptions(
          config,
          { secret: "", baseURL: "http://localhost", strict: false },
          NO_EMAILS,
          pinnedOptions("http://localhost", false)
        )
      ),
    create: ({ database, schema, secret, baseURL, strict }) => {
      assertTrustedOrigins(config.trustedOrigins ?? [], strict, "auth trustedOrigins");
      assertEmailSettings(config, strict);

      const pinned = pinnedOptions(baseURL, strict);
      const emails = createEmailQueue(config, config.appName ?? DEFAULT_APP_NAME);
      const options = compileOptions(config, { secret, baseURL, strict }, emails, pinned);
      const missing = findMissingSchema(options, schema);
      if (missing.length > 0)
        throw new LynAuthError(
          `Auth schema out of date: ${missing.join(", ")} missing. Run \`lyn auth generate\`, then \`lyn db generate\` and \`lyn db migrate\`.`
        );

      const instance = betterAuth({
        ...options,
        database: drizzleAdapter(database, { provider: "pg", schema }),
      });
      assertSupportedMethods(instance.api);
      return { instance, pinned, drainEmails: emails.drain };
    },
  };
};
