import { LynAuthError } from "#lyn/features/auth";
import { internalLogger } from "#lyn/logger";
import { currentRequestLog, errorForLog } from "#lyn/request-log";

export type AuthEmailKind =
  | "verify-email"
  | "reset-password"
  | "magic-link"
  | "email-otp"
  | "change-email"
  | "delete-account"
  | "organization-invitation";

export type AuthEmail = {
  kind: AuthEmailKind;
  to: string;
  /** Without line breaks. */
  subject: string;
  text: string;
  /** Every interpolated value is escaped. */
  html: string;
  /** The link to follow, for every kind except `email-otp`. */
  url?: string;
  /** The code to type, for `email-otp`. */
  otp?: string;
};

export type AuthEmailTemplateData = {
  appName: string;
  to: string;
  url?: string;
  otp?: string;
  /** For `organization-invitation`. */
  organization?: string;
  expiresInMinutes: number;
  /** The request that triggered the email, to read `Accept-Language`. */
  request?: Request;
};

export type AuthEmailTemplate = (data: AuthEmailTemplateData) => {
  subject: string;
  text: string;
  /** Defaults to `text`, escaped, one paragraph per blank line. */
  html?: string;
};

export type AuthEmailLocale = "en" | "fr";

export type AuthEmailConfig = {
  /**
   * Sends an auth email. Called in the background: the response does not
   * wait for it, and `stop()` waits up to 10 s for pending emails.
   * Without it, emails are logged in development and refused elsewhere.
   */
  send: (message: AuthEmail) => Promise<void>;
  /** Language of the built-in emails. @default "en" */
  locale?: AuthEmailLocale;
  /** Your own emails, per kind. Build `html` with the `html` tag so values are escaped. */
  templates?: Partial<Record<AuthEmailKind, AuthEmailTemplate>>;
};

const EXPIRES_IN_MINUTES: Record<AuthEmailKind, number> = {
  "verify-email": 60,
  "reset-password": 30,
  "magic-link": 5,
  "email-otp": 5,
  "change-email": 60,
  "delete-account": 24 * 60,
  "organization-invitation": 48 * 60,
};

const escapeValue = (value: unknown) => Bun.escapeHTML(String(value));

/**
 * Escapes every interpolated value, for `templates`.
 * @example html`<p>Hello ${name}</p>`
 */
export const html = (strings: TemplateStringsArray, ...values: unknown[]) =>
  strings.reduce((out, part, index) => out + escapeValue(values[index - 1]) + part);

type BuiltInEmail = { subject: string; intro: string; action: string };

const IGNORE_NOTICE: Record<AuthEmailLocale, string> = {
  en: "If you did not ask for this, ignore this email.",
  fr: "Si vous n'êtes pas à l'origine de cette demande, ignorez cet email.",
};

const BUILT_IN: Record<AuthEmailLocale, Record<AuthEmailKind, (data: AuthEmailTemplateData) => BuiltInEmail>> = {
  en: {
    "verify-email": ({ appName, expiresInMinutes }) => ({
      subject: `Verify your email for ${appName}`,
      intro: `Confirm your email address to finish signing up to ${appName}. The link expires in ${expiresInMinutes} minutes.`,
      action: "Verify my email",
    }),
    "reset-password": ({ appName, expiresInMinutes }) => ({
      subject: `Reset your ${appName} password`,
      intro: `Someone asked to reset the password of your ${appName} account. The link expires in ${expiresInMinutes} minutes.`,
      action: "Choose a new password",
    }),
    "magic-link": ({ appName, expiresInMinutes }) => ({
      subject: `Sign in to ${appName}`,
      intro: `Use this link to sign in to ${appName}. It expires in ${expiresInMinutes} minutes.`,
      action: "Sign in",
    }),
    "email-otp": ({ appName, expiresInMinutes }) => ({
      subject: `Your ${appName} code`,
      intro: `Your ${appName} code expires in ${expiresInMinutes} minutes.`,
      action: "Code",
    }),
    "change-email": ({ appName }) => ({
      subject: `Confirm the email change for ${appName}`,
      intro: `Someone asked to change the email address of your ${appName} account.`,
      action: "Confirm the change",
    }),
    "delete-account": ({ appName }) => ({
      subject: `Confirm the deletion of your ${appName} account`,
      intro: `Someone asked to delete your ${appName} account. This cannot be undone.`,
      action: "Delete my account",
    }),
    "organization-invitation": ({ appName, organization }) => ({
      subject: `Join ${organization ?? "an organization"} on ${appName}`,
      intro: `You are invited to join ${organization ?? "an organization"} on ${appName}.`,
      action: "Accept the invitation",
    }),
  },
  fr: {
    "verify-email": ({ appName, expiresInMinutes }) => ({
      subject: `Vérifiez votre email pour ${appName}`,
      intro: `Confirmez votre adresse email pour terminer votre inscription à ${appName}. Le lien expire dans ${expiresInMinutes} minutes.`,
      action: "Vérifier mon email",
    }),
    "reset-password": ({ appName, expiresInMinutes }) => ({
      subject: `Réinitialisez votre mot de passe ${appName}`,
      intro: `Une réinitialisation du mot de passe de votre compte ${appName} a été demandée. Le lien expire dans ${expiresInMinutes} minutes.`,
      action: "Choisir un nouveau mot de passe",
    }),
    "magic-link": ({ appName, expiresInMinutes }) => ({
      subject: `Connexion à ${appName}`,
      intro: `Utilisez ce lien pour vous connecter à ${appName}. Il expire dans ${expiresInMinutes} minutes.`,
      action: "Me connecter",
    }),
    "email-otp": ({ appName, expiresInMinutes }) => ({
      subject: `Votre code ${appName}`,
      intro: `Votre code ${appName} expire dans ${expiresInMinutes} minutes.`,
      action: "Code",
    }),
    "change-email": ({ appName }) => ({
      subject: `Confirmez le changement d'email pour ${appName}`,
      intro: `Un changement de l'adresse email de votre compte ${appName} a été demandé.`,
      action: "Confirmer le changement",
    }),
    "delete-account": ({ appName }) => ({
      subject: `Confirmez la suppression de votre compte ${appName}`,
      intro: `La suppression de votre compte ${appName} a été demandée. Elle est définitive.`,
      action: "Supprimer mon compte",
    }),
    "organization-invitation": ({ appName, organization }) => ({
      subject: `Rejoignez ${organization ?? "une organisation"} sur ${appName}`,
      intro: `Vous êtes invité à rejoindre ${organization ?? "une organisation"} sur ${appName}.`,
      action: "Accepter l'invitation",
    }),
  },
};

const builtInTemplate =
  (kind: AuthEmailKind, locale: AuthEmailLocale): AuthEmailTemplate =>
  (data) => {
    const { subject, intro, action } = BUILT_IN[locale][kind](data);
    const call = data.otp ? `${action}: ${data.otp}` : `${action}: ${data.url}`;
    const button = data.otp
      ? html`<p><strong>${data.otp}</strong></p>`
      : html`<p><a href="${data.url}">${action}</a></p>`;
    return {
      subject,
      text: `${intro}\n\n${call}\n\n${IGNORE_NOTICE[locale]}`,
      html: html`<p>${intro}</p>` + button + html`<p>${IGNORE_NOTICE[locale]}</p>`,
    };
  };

const textToHtml = (text: string) =>
  text
    .split(/\n{2,}/)
    .map((paragraph) => html`<p>${paragraph}</p>`)
    .join("");

const assertHttpLink = (url: string) => {
  const { protocol } = new URL(url);
  if (protocol !== "https:" && protocol !== "http:")
    throw new LynAuthError("Auth emails only link to http(s) URLs");
};

export const renderAuthEmail = (
  kind: AuthEmailKind,
  data: Omit<AuthEmailTemplateData, "expiresInMinutes">,
  { locale = "en", templates = {} }: Pick<AuthEmailConfig, "locale" | "templates"> = {}
): AuthEmail => {
  if (data.url) assertHttpLink(data.url);
  const template = templates[kind] ?? builtInTemplate(kind, locale);
  const rendered = template({ ...data, expiresInMinutes: EXPIRES_IN_MINUTES[kind] });
  return {
    kind,
    to: data.to,
    subject: rendered.subject.replace(/[\r\n]+/g, " "),
    text: rendered.text,
    html: rendered.html ?? textToHtml(rendered.text),
    ...(data.url ? { url: data.url } : {}),
    ...(data.otp ? { otp: data.otp } : {}),
  };
};

const EMAIL_DRAIN_TIMEOUT_MS = 10_000;

const authLog = () => currentRequestLog() ?? internalLogger;

export type EmailQueue = {
  track: (work: Promise<unknown>) => void;
  send: (kind: AuthEmailKind, data: Omit<AuthEmailTemplateData, "appName" | "expiresInMinutes">) => Promise<void>;
  drain: () => Promise<void>;
};

export const createEmailQueue = (config: AuthEmailConfig | undefined, appName: string): EmailQueue => {
  const pending = new Set<Promise<unknown>>();

  const track = (work: Promise<unknown>) => {
    const tracked = work
      .catch((error) => internalLogger.error(errorForLog(error), "Auth background task failed"))
      .finally(() => pending.delete(tracked));
    pending.add(tracked);
  };

  const deliver = async (email: AuthEmail) => {
    if (config) return config.send(email);
    authLog().info(
      { kind: email.kind, to: email.to, url: email.url, otp: email.otp },
      "Auth email (no email.send configured, logged instead)"
    );
  };

  // Never awaited by better-auth: the response time must not reveal whether the email exists.
  const send: EmailQueue["send"] = async (kind, data) => {
    track(Promise.resolve().then(() => deliver(renderAuthEmail(kind, { ...data, appName }, config))));
  };

  const drain = async () => {
    await Promise.race([Promise.allSettled([...pending]), Bun.sleep(EMAIL_DRAIN_TIMEOUT_MS)]);
    if (pending.size > 0)
      internalLogger.warn({ dropped: pending.size }, "Auth emails still pending at stop() were dropped");
  };

  return { track, send, drain };
};

export const NO_EMAILS: EmailQueue = { track: () => {}, send: async () => {}, drain: async () => {} };
