import {
  createEmailQueue,
  NO_EMAILS,
  type AuthEmailConfig,
  type EmailQueue,
} from "#lyn/auth-email";
import type { EnvConfig } from "#lyn/env";
import {
  assertTrustedOrigins,
  LynAuthError,
  type AuthBuildInput,
  type LynAuthDefinition,
  type PinnedAuthOptions,
} from "#lyn/features/auth";
import { CLIENT_IP_HEADER } from "#lyn/client-ip";
import { internalLogger } from "#lyn/logger";
import { currentRequestLog } from "#lyn/request-log";
import { apiKey, type ApiKeyConfigurationOptions, type ApiKeyOptions } from "@better-auth/api-key";
import { passkey } from "@better-auth/passkey";
import { betterAuth, type BetterAuthOptions, type BetterAuthPlugin } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { createAuthMiddleware } from "better-auth/api";
import { getAuthTables, type BetterAuthDBSchema } from "better-auth/db";
import {
  admin,
  bearer,
  emailOTP,
  haveIBeenPwned,
  jwt,
  magicLink,
  organization,
  twoFactor,
  type AdminOptions,
  type DefaultOrganizationPlugin,
  type OrganizationOptions,
} from "better-auth/plugins";
import { getTableColumns, is, Table } from "drizzle-orm";

export {
  html,
  renderAuthEmail,
  type AuthEmail,
  type AuthEmailKind,
  type AuthEmailLocale,
  type AuthEmailTemplate,
  type AuthEmailTemplateData,
} from "#lyn/auth-email";
export { APIError, createAuthMiddleware } from "better-auth/api";
export * from "better-auth/plugins";
export type { BetterAuthPlugin } from "better-auth";
export { apiKey } from "@better-auth/api-key";
export { passkey } from "@better-auth/passkey";

type AdditionalFields = NonNullable<NonNullable<BetterAuthOptions["user"]>["additionalFields"]>;

type SocialProvidersOptions = NonNullable<BetterAuthOptions["socialProviders"]>;

export type SocialProviderId = keyof SocialProvidersOptions & string;

/** `clientId` and `clientSecret` default to `<PROVIDER>_CLIENT_ID` and `<PROVIDER>_CLIENT_SECRET`. */
export type SocialConfig = {
  [Provider in SocialProviderId]?: true | Partial<SocialProvidersOptions[Provider]>;
};

export type OrganizationConfig = Omit<OrganizationOptions, "sendInvitationEmail"> & {
  /** Page of your front end accepting an invitation; `?id=<invitation id>` is appended. Without it, no email is sent. */
  invitationURL?: string;
};

/** Only the header is configurable: key hashing and the session guarded routes rely on stay pinned. */
export type ApiKeyConfig = ApiKeyOptions & Pick<ApiKeyConfigurationOptions, "apiKeyHeaders">;

export type AuthConfig = {
  /** Shown in emails and authenticator apps. @default "Lyn app" */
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
  /** OAuth providers. Apple also trusts `https://appleid.apple.com`. */
  social?: SocialConfig;
  /** Sign in with a link sent by email. */
  magicLink?: true;
  /** Sign in, verify the email or reset the password with a code sent by email. */
  emailOtp?: true;
  /** Accept `Authorization: Bearer <session token>`, for mobile apps and CLIs. */
  bearer?: true;
  /** TOTP, backup codes and email codes as a second factor. */
  twoFactor?: true;
  /**
   * Refuse passwords found in public breaches, through the Have I Been
   * Pwned range API (only the first 5 characters of the SHA-1 leave the server).
   */
  rejectBreachedPasswords?: true;
  /** Teams, members, roles and invitations. Enables the `{ permission, organization }` guard. */
  organization?: true | OrganizationConfig;
  /** Roles, bans and impersonation. Enables the `{ role }` guard. */
  admin?: true | AdminOptions;
  /**
   * API keys, accepted by guarded routes in the `x-api-key` header, or in
   * `apiKeyHeaders` (one name or several).
   */
  apiKey?: true | ApiKeyConfig;
  /** WebAuthn passkeys, for the host of BETTER_AUTH_URL. */
  passkey?: true;
  /** A JWKS endpoint and JWTs for other services. */
  jwt?: true;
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
     * revocation or password reset takes up to this long to apply on
     * `true` and `"optional"` routes; role and permission guards always
     * read the database.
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
  accountLinking?: {
    /**
     * Providers whose sign-in links to an existing account even when the
     * provider does not say the email is verified. Dangerous: the
     * provider's own claim is then ignored.
     * @default []
     */
    trustedProvidersWithoutVerifiedEmail?: SocialProviderId[];
  };
  /**
   * Where rate-limit counters live. `"database"` shares them between
   * instances (run `lyn auth generate` for the table).
   * @default "memory"
   */
  rateLimitStorage?: "memory" | "database";
  /** better-auth plugins, used as given: Lyn sets no defaults for them. */
  plugins?: readonly BetterAuthPlugin[];
  email?: AuthEmailConfig;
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

type Enabled<TConfig, TKey extends string, TPlugin> = TConfig extends { [Key in TKey]: true | object }
  ? [TPlugin]
  : [];

type LynPlugins<TConfig> = [
  ...Enabled<TConfig, "twoFactor", ReturnType<typeof twoFactor>>,
  ...Enabled<TConfig, "magicLink", ReturnType<typeof magicLink>>,
  ...Enabled<TConfig, "emailOtp", ReturnType<typeof emailOTP>>,
  ...Enabled<TConfig, "bearer", ReturnType<typeof bearer>>,
  ...Enabled<TConfig, "organization", DefaultOrganizationPlugin<{}>>,
  ...Enabled<TConfig, "admin", ReturnType<typeof admin<{}>>>,
  ...Enabled<TConfig, "apiKey", ReturnType<typeof apiKey>>,
  ...Enabled<TConfig, "passkey", ReturnType<typeof passkey>>,
  ...Enabled<TConfig, "jwt", ReturnType<typeof jwt>>,
];

type CompiledOptions<TConfig extends AuthConfig> = {
  database: ReturnType<typeof drizzleAdapter>;
  plugins: [
    ...LynPlugins<TConfig>,
    ...(TConfig["plugins"] extends readonly BetterAuthPlugin[] ? TConfig["plugins"] : []),
  ];
  user: { additionalFields: FieldsOf<TConfig["user"]> };
  session: { additionalFields: FieldsOf<TConfig["session"]> };
};

export type AuthInstance<TConfig extends AuthConfig> = ReturnType<
  typeof betterAuth<CompiledOptions<TConfig>>
>;

type GuardKindsOf<TConfig> =
  | (TConfig extends { admin: true | object } ? "role" : never)
  | (TConfig extends { organization: true | object } ? "permission" : never);

export type AuthDefinition<TConfig extends AuthConfig> = LynAuthDefinition<
  AuthInstance<TConfig>,
  GuardKindsOf<TConfig>
> & {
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
const SUPPORTED_AUTH_METHODS = new Set(["GET", "POST"]);
// better-auth's own default, not exported by the plugin.
const DEFAULT_API_KEY_HEADER = "x-api-key";
const APPLE_ORIGIN = "https://appleid.apple.com";

// OWASP baseline for argon2id: 19 MiB, 2 iterations.
const PASSWORD_HASH = { algorithm: "argon2id", memoryCost: 19_456, timeCost: 2 } as const;

const SIGN_IN_RULE = { window: 60, max: 5 };
const EMAIL_SENDING_RULE = { window: 60, max: 3 };

// better-auth applies the first matching rule: specific paths come before wildcards.
const RATE_LIMIT_RULES = {
  "/sign-in/magic-link": EMAIL_SENDING_RULE,
  "/email-otp/send-verification-otp": EMAIL_SENDING_RULE,
  "/request-password-reset": EMAIL_SENDING_RULE,
  "/send-verification-email": EMAIL_SENDING_RULE,
  "/organization/invite-member": EMAIL_SENDING_RULE,
  "/sign-up/*": EMAIL_SENDING_RULE,
  "/sign-in/*": SIGN_IN_RULE,
  "/two-factor/*": SIGN_IN_RULE,
};

const EMAIL_PATTERN = /[^\s@<>"'(),;:]+@[^\s@<>"'(),;:]+\.[^\s@<>"'(),;:]+/g;
const REDACTED_EMAIL = "[email]";

const AUDITED_ENDPOINTS: Record<string, string> = {
  "/sign-up/email": "auth.signUp",
  "/sign-in/email": "auth.signIn",
  "/sign-in/magic-link": "auth.signIn",
  "/sign-in/email-otp": "auth.signIn",
  "/sign-in/social": "auth.signIn",
  "/sign-out": "auth.signOut",
  "/reset-password": "auth.passwordReset",
  "/revoke-session": "auth.sessionRevoked",
  "/revoke-sessions": "auth.sessionRevoked",
  "/revoke-other-sessions": "auth.sessionRevoked",
};

const authLog = () => currentRequestLog() ?? internalLogger;

const auditPlugin = {
  id: "lyn-audit",
  hooks: {
    after: [
      {
        matcher: (context: { path?: string }) =>
          context.path !== undefined && context.path in AUDITED_ENDPOINTS,
        handler: createAuthMiddleware(async (context) => {
          const event = AUDITED_ENDPOINTS[context.path]!;
          const returned = context.context.returned;
          if (returned instanceof Error) {
            const code = "body" in returned ? (returned.body as { code?: string })?.code : undefined;
            if (event === "auth.signIn")
              authLog().warn(
                { event: "auth.signIn.failed", method: context.path.split("/")[2], code },
                "Sign-in failed"
              );
            return;
          }
          const userId = context.context.newSession?.user.id ?? context.context.session?.user.id;
          authLog().info({ event, userId }, event);
        }),
      },
    ],
  },
} satisfies BetterAuthPlugin;

const settingsOf = <T extends object>(value: true | T | undefined): T | undefined =>
  value === true ? ({} as T) : value;

const emailAndPasswordSettings = (config: AuthConfig) => settingsOf(config.emailAndPassword);

// Allowlist, not a spread: an untyped caller could otherwise unpin key hashing or sessions.
const apiKeySettings = (
  config: AuthConfig
): (ApiKeyConfigurationOptions & ApiKeyOptions) | undefined => {
  if (!config.apiKey) return undefined;
  const settings = settingsOf(config.apiKey);
  return {
    enableSessionForAPIKeys: true,
    apiKeyHeaders: settings?.apiKeyHeaders,
    schema: settings?.schema,
  };
};

const apiKeyHeadersOf = (config: AuthConfig): string[] =>
  config.apiKey ? [settingsOf(config.apiKey)?.apiKeyHeaders ?? DEFAULT_API_KEY_HEADER].flat() : [];

const isHeaderName = (header: unknown) => typeof header === "string" && header.trim() !== "";

const assertApiKeyHeaders = (config: AuthConfig) => {
  const headers: unknown[] = apiKeyHeadersOf(config);
  if (config.apiKey && (headers.length === 0 || !headers.every(isHeaderName)))
    throw new LynAuthError(
      "auth apiKey.apiKeyHeaders must be a header name or a non-empty list of header names"
    );
};

const requestOf = (context?: { request?: Request }) => context?.request;

type CredentialField = "clientId" | "clientSecret";

const envKeyOf = (provider: string, field: CredentialField) => `${provider}:${field}`;

const envNameOf = (provider: string, field: CredentialField) =>
  `${provider.replace(/[A-Z]/g, (letter) => `_${letter}`).toUpperCase()}_${field === "clientId" ? "CLIENT_ID" : "CLIENT_SECRET"}`;

const CREDENTIAL_FIELDS: CredentialField[] = ["clientId", "clientSecret"];

const socialEnv = (social: SocialConfig = {}): EnvConfig =>
  Object.fromEntries(
    Object.entries(social).flatMap(([provider, settings]) => {
      const given = settingsOf(settings) as Partial<Record<CredentialField, string>>;
      return CREDENTIAL_FIELDS.filter((field) => !given[field]).map((field) => [
        envKeyOf(provider, field),
        { name: envNameOf(provider, field), type: "string" },
      ]);
    })
  );

type MicrosoftProfile = { xms_edov?: boolean };

// Entra ID's email claim can be set by any tenant admin (nOAuth): it never proves ownership.
const withUnverifiedMicrosoftEmail = (settings: Record<string, unknown>) => {
  const mapProfileToUser = settings.mapProfileToUser as
    | ((profile: MicrosoftProfile) => object | Promise<object>)
    | undefined;
  return {
    ...settings,
    mapProfileToUser: async (profile: MicrosoftProfile) => ({
      ...(await mapProfileToUser?.(profile)),
      emailVerified: profile.xms_edov === true,
    }),
  };
};

const socialProviders = (social: SocialConfig = {}, env: Record<string, unknown>) =>
  Object.fromEntries(
    Object.entries(social).map(([provider, settings]) => {
      const given = settingsOf(settings) as Record<string, unknown>;
      const resolved = {
        ...given,
        clientId: given.clientId ?? env[envKeyOf(provider, "clientId")],
        clientSecret: given.clientSecret ?? env[envKeyOf(provider, "clientSecret")],
      };
      return [provider, provider === "microsoft" ? withUnverifiedMicrosoftEmail(resolved) : resolved];
    })
  ) as SocialProvidersOptions;

const invitationUrl = (base: string, id: string) => {
  const url = new URL(base);
  url.searchParams.set("id", id);
  return url.toString();
};

const lynPlugins = (config: AuthConfig, emails: EmailQueue, appName: string, baseURL: string) => {
  const organizationSettings = settingsOf(config.organization);
  const invitationURL = organizationSettings?.invitationURL;
  const plugins: (BetterAuthPlugin | undefined | false)[] = [
    config.twoFactor &&
      twoFactor({
        issuer: appName,
        otpOptions: {
          sendOTP: ({ user, otp }, context) =>
            emails.send("email-otp", { to: user.email, otp, request: requestOf(context) }),
        },
      }),
    config.magicLink &&
      magicLink({
        sendMagicLink: ({ email, url }, context) =>
          emails.send("magic-link", { to: email, url, request: requestOf(context) }),
      }),
    config.emailOtp &&
      emailOTP({
        sendVerificationOTP: ({ email, otp }, context) =>
          emails.send("email-otp", { to: email, otp, request: requestOf(context) }),
      }),
    config.bearer && bearer(),
    config.rejectBreachedPasswords && haveIBeenPwned(),
    organizationSettings &&
      organization({
        ...organizationSettings,
        sendInvitationEmail: invitationURL
          ? ({ id, email, organization }, request) =>
              emails.send("organization-invitation", {
                to: email,
                url: invitationUrl(invitationURL, id),
                organization: organization.name,
                request,
              })
          : undefined,
      }),
    config.admin && admin(settingsOf(config.admin)),
    config.apiKey && apiKey(apiKeySettings(config)),
    config.passkey && passkey({ rpName: appName, rpID: new URL(baseURL).hostname }),
    config.jwt && jwt(),
  ];
  return plugins.filter((plugin): plugin is BetterAuthPlugin => Boolean(plugin));
};

type CompileInput = Omit<AuthBuildInput, "database" | "schema">;

const compileOptions = (
  config: AuthConfig,
  { secret, secrets, baseURL, env }: CompileInput,
  emails: EmailQueue,
  pinned: PinnedAuthOptions
): BetterAuthOptions => {
  const emailAndPassword = emailAndPasswordSettings(config);
  const requireEmailVerification = emailAndPassword?.requireEmailVerification ?? true;
  const appName = config.appName ?? DEFAULT_APP_NAME;
  const { session, user } = config;

  return {
    appName,
    basePath: config.basePath ?? DEFAULT_BASE_PATH,
    secret,
    secrets,
    baseURL,
    trustedOrigins: [...(config.trustedOrigins ?? []), ...(config.social?.apple ? [APPLE_ORIGIN] : [])],
    telemetry: { enabled: false },
    logger: {
      level: "info",
      log: (level, message) => internalLogger[level](message.replace(EMAIL_PATTERN, REDACTED_EMAIL)),
    },
    emailAndPassword: emailAndPassword && {
      enabled: true,
      requireEmailVerification,
      minPasswordLength: emailAndPassword.minPasswordLength ?? DEFAULT_MIN_PASSWORD_LENGTH,
      maxPasswordLength: emailAndPassword.maxPasswordLength ?? DEFAULT_MAX_PASSWORD_LENGTH,
      autoSignIn: emailAndPassword.autoSignIn,
      revokeSessionsOnPasswordReset: true,
      resetPasswordTokenExpiresIn: RESET_PASSWORD_TOKEN_SECONDS,
      sendResetPassword: ({ user, url }, request) =>
        emails.send("reset-password", { to: user.email, url, request }),
      password: {
        hash: (password) => Bun.password.hash(password, PASSWORD_HASH),
        verify: ({ hash, password }) => Bun.password.verify(password, hash),
      },
    },
    emailVerification: {
      sendVerificationEmail: ({ user, url }, request) =>
        emails.send("verify-email", { to: user.email, url, request }),
      sendOnSignUp: config.emailVerification?.sendOnSignUp ?? requireEmailVerification,
      autoSignInAfterVerification: config.emailVerification?.autoSignInAfterVerification ?? true,
    },
    socialProviders: socialProviders(config.social, env),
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
        sendChangeEmailConfirmation: ({ user, url }, request) =>
          emails.send("change-email", { to: user.email, url, request }),
      },
      deleteUser: {
        enabled: user?.allowDeletion ?? false,
        sendDeleteAccountVerification: ({ user, url }, request) =>
          emails.send("delete-account", { to: user.email, url, request }),
      },
    },
    account: {
      encryptOAuthTokens: true,
      accountLinking: {
        trustedProviders: config.accountLinking?.trustedProvidersWithoutVerifiedEmail ?? [],
      },
    },
    rateLimit: {
      enabled: true,
      window: 10,
      max: 100,
      customRules: RATE_LIMIT_RULES,
      storage: config.rateLimitStorage ?? "memory",
    },
    onAPIError: config.errorURL ? { errorURL: config.errorURL } : undefined,
    plugins: [
      ...lynPlugins(config, emails, appName, baseURL),
      ...(config.plugins ?? []),
      ...(config.auditLog === false ? [] : [auditPlugin]),
    ],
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

const SENDS_EMAIL: (keyof AuthConfig)[] = ["emailAndPassword", "magicLink", "emailOtp", "twoFactor"];

const assertEmailSettings = (config: AuthConfig, strict: boolean) => {
  const needsEmail = SENDS_EMAIL.filter((key) => config[key]);
  if (strict && needsEmail.length > 0 && !config.email)
    throw new LynAuthError(
      `auth email.send is required outside development: ${needsEmail.join(", ")} send emails`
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

const TABLES_INPUT: CompileInput = {
  secret: "",
  secrets: undefined,
  baseURL: "http://localhost",
  strict: false,
  env: {},
};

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
  assertApiKeyHeaders(config);

  return {
    basePath,
    cookieDomain: config.cookieDomain,
    apiKeyHeaders: apiKeyHeadersOf(config),
    env: socialEnv(config.social),
    tables: () =>
      getAuthTables(
        compileOptions(config, TABLES_INPUT, NO_EMAILS, pinnedOptions(TABLES_INPUT.baseURL, false))
      ),
    create: ({ database, schema, ...input }) => {
      assertTrustedOrigins(config.trustedOrigins ?? [], input.strict, "auth trustedOrigins");
      assertEmailSettings(config, input.strict);

      const pinned = pinnedOptions(input.baseURL, input.strict);
      const emails = createEmailQueue(config.email, config.appName ?? DEFAULT_APP_NAME);
      const options = compileOptions(config, input, emails, pinned);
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
