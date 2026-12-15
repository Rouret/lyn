import { html, renderAuthEmail } from "#lyn/auth";
import { describe, expect, it } from "bun:test";

const LINK_KINDS = [
  "verify-email",
  "reset-password",
  "magic-link",
  "change-email",
  "delete-account",
  "organization-invitation",
] as const;

const BASE = { appName: "Acme <Corp>", to: "a@b.c" };
const URL_WITH_QUERY = "https://acme.test/verify?token=a&next=/home";

const LOCALES = {
  en: { ignore: "If you did not ask for this, ignore this email.", unknownOrganization: "an organization" },
  fr: {
    ignore: "Si vous n'êtes pas à l'origine de cette demande, ignorez cet email.",
    unknownOrganization: "une organisation",
  },
} as const;

const SUBJECTS = {
  en: {
    "verify-email": "Verify your email for Acme <Corp>",
    "reset-password": "Reset your Acme <Corp> password",
    "magic-link": "Sign in to Acme <Corp>",
    "email-otp": "Your Acme <Corp> code",
    "change-email": "Confirm the email change for Acme <Corp>",
    "delete-account": "Confirm the deletion of your Acme <Corp> account",
    "organization-invitation": "Join Team on Acme <Corp>",
  },
  fr: {
    "verify-email": "Vérifiez votre email pour Acme <Corp>",
    "reset-password": "Réinitialisez votre mot de passe Acme <Corp>",
    "magic-link": "Connexion à Acme <Corp>",
    "email-otp": "Votre code Acme <Corp>",
    "change-email": "Confirmez le changement d'email pour Acme <Corp>",
    "delete-account": "Confirmez la suppression de votre compte Acme <Corp>",
    "organization-invitation": "Rejoignez Team sur Acme <Corp>",
  },
} as const;

describe("auth emails", () => {
  describe.each(["en", "fr"] as const)("in %s", (locale) => {
    it.each([...LINK_KINDS])("renders %s with its link", (kind) => {
      const email = renderAuthEmail(kind, { ...BASE, url: URL_WITH_QUERY, organization: "Team" }, { locale });

      expect(email.kind).toBe(kind);
      expect(email.to).toBe("a@b.c");
      expect(email.url).toBe(URL_WITH_QUERY);
      expect(email.otp).toBeUndefined();
      expect(email.subject).toBe(SUBJECTS[locale][kind]);
      expect(email.text).toContain(URL_WITH_QUERY);
      expect(email.text.endsWith(LOCALES[locale].ignore)).toBe(true);
      expect(email.html).toContain("Acme &lt;Corp&gt;");
      expect(email.html).not.toContain("Acme <Corp>");
      expect(email.html).toContain(`href="${URL_WITH_QUERY.replaceAll("&", "&amp;")}"`);
      expect(email.html).toContain(Bun.escapeHTML(LOCALES[locale].ignore));
    });

    it("renders email-otp with its code and no link", () => {
      const email = renderAuthEmail("email-otp", { ...BASE, otp: "123456" }, { locale });

      expect(email.subject).toBe(SUBJECTS[locale]["email-otp"]);
      expect(email.otp).toBe("123456");
      expect(email.url).toBeUndefined();
      expect(email.text).toContain("123456");
      expect(email.html).toContain("<strong>123456</strong>");
      expect(email.html).not.toContain("href=");
    });

    it("names an unknown organization generically", () => {
      const email = renderAuthEmail("organization-invitation", { ...BASE, url: URL_WITH_QUERY }, { locale });

      expect(email.subject).toContain(LOCALES[locale].unknownOrganization);
    });
  });

  it("writes the expiry of each kind", () => {
    const expiries = {
      "verify-email": "60",
      "reset-password": "30",
      "magic-link": "5",
    } as const;
    for (const [kind, minutes] of Object.entries(expiries))
      expect(
        renderAuthEmail(kind as keyof typeof expiries, { ...BASE, url: URL_WITH_QUERY }).text
      ).toContain(`${minutes} minutes`);
  });

  it("speaks English by default and French on request", () => {
    expect(renderAuthEmail("magic-link", { ...BASE, url: URL_WITH_QUERY }).subject).toBe(
      "Sign in to Acme <Corp>"
    );
    expect(
      renderAuthEmail("magic-link", { ...BASE, url: URL_WITH_QUERY }, { locale: "fr" }).subject
    ).toBe("Connexion à Acme <Corp>");
  });

  it("lets a user template override one kind, in any locale", () => {
    const templates = {
      "magic-link": ({ url }: { url?: string }) => ({
        subject: "Custom\nsubject",
        text: `Go: ${url}`,
        html: html`<a href="${url}">Go</a>`,
      }),
    };

    const custom = renderAuthEmail("magic-link", { ...BASE, url: URL_WITH_QUERY }, { locale: "fr", templates });
    const builtIn = renderAuthEmail("verify-email", { ...BASE, url: URL_WITH_QUERY }, { locale: "fr", templates });

    expect(custom.subject).toBe("Custom subject");
    expect(custom.text).toBe(`Go: ${URL_WITH_QUERY}`);
    expect(builtIn.subject).toBe("Vérifiez votre email pour Acme <Corp>");
  });

  it("builds the html from the text of a template without html, escaped", () => {
    const email = renderAuthEmail(
      "reset-password",
      { ...BASE, url: URL_WITH_QUERY },
      { templates: { "reset-password": () => ({ subject: "S", text: "Hi <b>\n\nBye" }) } }
    );

    expect(email.html).toBe("<p>Hi &lt;b&gt;</p><p>Bye</p>");
  });
});
