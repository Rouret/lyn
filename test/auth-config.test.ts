import { defineAuth, renderAuthEmail, twoFactor, type AuthConfig } from "#lyn/auth";
import { renderAuthSchema } from "#lyn/cli/auth";
import { mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { LynAuthError, LynEnvError, Lyn, z } from "#lyn/index";
import type { LynConfig } from "#lyn/types";
import { internalLogger } from "#lyn/logger";
import { describe, expect, it, spyOn } from "bun:test";
import pino from "pino";
import { TEST_LYN_CONFIG } from "test/constantsTest";
import * as authSchema from "test/fixtures/auth-schema";

const UNREACHABLE_DATABASE_URL = "postgres://lyn:lyn@127.0.0.1:1/lyn";
const VALID_ENV = {
  BETTER_AUTH_SECRET: "k3dP9vQ2xL7mN4wR8tY1zB6cF5hJ0sAa",
  BETTER_AUTH_URL: "http://localhost:3000",
};

const withEnv = <T>(values: Record<string, string | undefined>, run: () => T): T => {
  const previous = Object.fromEntries(Object.keys(values).map((name) => [name, Bun.env[name]]));
  const assign = (entries: Record<string, string | undefined>) => {
    for (const [name, value] of Object.entries(entries)) {
      if (value === undefined) delete Bun.env[name];
      else Bun.env[name] = value;
    }
  };
  assign(values);
  try {
    return run();
  } finally {
    assign(previous);
  }
};

const createApp = (
  authConfig: AuthConfig = { emailAndPassword: true },
  config: Partial<LynConfig> = {},
  schema: Record<string, unknown> = authSchema
) =>
  new Lyn({
    ...TEST_LYN_CONFIG,
    ...config,
    database: { schema, url: UNREACHABLE_DATABASE_URL },
    auth: defineAuth(authConfig),
  });

const STRICT = { ...VALID_ENV, NODE_ENV: "staging", BETTER_AUTH_URL: "https://api.example.com" };
const STRICT_READY: Partial<LynConfig> = { server: { clientIp: "socket" } };
const SEND = { send: async () => {} };

describe("auth environment", () => {
  it("reports missing auth variables with the others", () => {
    withEnv({ BETTER_AUTH_SECRET: undefined, BETTER_AUTH_URL: undefined }, () => {
      expect(() => createApp()).toThrow(
        new LynEnvError(["BETTER_AUTH_SECRET: missing", "BETTER_AUTH_URL: missing"])
      );
    });
  });

  it("refuses a short secret", () => {
    withEnv({ ...VALID_ENV, BETTER_AUTH_SECRET: "too-short" }, () => {
      expect(() => createApp()).toThrow("BETTER_AUTH_SECRET: expected at least 32 characters");
    });
  });

  it("refuses a placeholder secret", () => {
    withEnv({ ...VALID_ENV, BETTER_AUTH_SECRET: "better-auth-secret-12345678901234567890" }, () => {
      expect(() => createApp()).toThrow("openssl rand -base64 32");
    });
  });

  it('refuses "*" in BETTER_AUTH_TRUSTED_ORIGINS', () => {
    withEnv({ ...VALID_ENV, BETTER_AUTH_TRUSTED_ORIGINS: "https://a.example.com, *" }, () => {
      expect(() => createApp()).toThrow('BETTER_AUTH_TRUSTED_ORIGINS: "*" would trust every origin');
    });
  });

  it("builds in development without clientIp or email.send", () => {
    withEnv(VALID_ENV, () => {
      expect(() => createApp()).not.toThrow();
    });
  });
});

describe("strict environments", () => {
  it("accepts a complete configuration", () => {
    withEnv(STRICT, () => {
      expect(() => createApp({ emailAndPassword: true, email: SEND }, STRICT_READY)).not.toThrow();
    });
  });

  it("requires https", () => {
    withEnv({ ...STRICT, BETTER_AUTH_URL: "http://api.example.com" }, () => {
      expect(() => createApp({ emailAndPassword: true, email: SEND }, STRICT_READY)).toThrow(
        "BETTER_AUTH_URL must use https outside development"
      );
    });
  });

  it("requires server.clientIp", () => {
    withEnv(STRICT, () => {
      expect(() => createApp({ emailAndPassword: true, email: SEND })).toThrow(
        "server.clientIp is required with auth outside development"
      );
    });
  });

  it("requires email.send", () => {
    withEnv(STRICT, () => {
      expect(() => createApp({ emailAndPassword: true }, STRICT_READY)).toThrow(
        "auth email.send is required outside development"
      );
    });
  });

  it("refuses wildcard trusted origins", () => {
    withEnv(STRICT, () => {
      expect(() =>
        createApp(
          { emailAndPassword: true, email: SEND, trustedOrigins: ["https://*.example.com"] },
          STRICT_READY
        )
      ).toThrow("wildcard origins (https://*.example.com) are only allowed in development");
    });
  });
});

describe("auth configuration", () => {
  it("needs a database", () => {
    withEnv(VALID_ENV, () => {
      // @ts-expect-error auth requires database
      expect(() => new Lyn({ ...TEST_LYN_CONFIG, auth: defineAuth({ emailAndPassword: true }) })).toThrow(
        new LynAuthError("auth needs a database: pass `database: { schema }` to new Lyn()")
      );
    });
  });

  it.each([
    [{ origin: "*" as const }, 'cors.origin "*" cannot be used with auth'],
    [{ origin: ["https://app.example.com"] }, "cors.credentials must be true with auth"],
  ])("refuses cors %p", (cors, message) => {
    withEnv(VALID_ENV, () => {
      expect(() => createApp(undefined, { cors })).toThrow(message);
    });
  });

  it("names the missing tables and columns", () => {
    const { user: _user, ...withoutUser } = authSchema;
    withEnv(VALID_ENV, () => {
      expect(() => createApp(undefined, {}, withoutUser)).toThrow(
        "Auth schema out of date: user missing. Run `lyn auth generate`, then `lyn db generate` and `lyn db migrate`."
      );
      expect(() =>
        createApp({
          emailAndPassword: true,
          user: { additionalFields: { locale: { type: "string", required: false } } },
        })
      ).toThrow("Auth schema out of date: user.locale missing.");
    });
  });

  it("reserves the auth base path by segments", () => {
    withEnv(VALID_ENV, () => {
      const app = createApp();
      expect(() => app.get("/api/auth/session", () => "mine")).toThrow(
        "Route path /api/auth/session is reserved: /api/auth belongs to auth"
      );
      expect(() => app.get("/api/auth", () => "mine")).toThrow("is reserved");
      expect(() => app.get("/api/authors", () => "ok")).not.toThrow();
    });
  });

  it("refuses a guard when no auth is configured", () => {
    expect(() =>
      // @ts-expect-error auth guards need auth
      new Lyn(TEST_LYN_CONFIG).get("/me", () => "me", { auth: true })
    ).toThrow("declares auth, but no auth is configured");
  });

  it("answers 401 before validating the body", async () => {
    const app = withEnv(VALID_ENV, () =>
      createApp().post("/notes", ({ body }) => body, {
        auth: true,
        body: z.object({ text: z.string() }),
      })
    );

    const response = await app.handle(
      new Request("http://localhost/notes", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: "{}",
      })
    );

    expect(response.status).toBe(401);
    expect(await response.json()).toMatchObject({ code: "UNAUTHORIZED" });
  });
});

describe("auth emails", () => {
  it("escapes values in the HTML and strips line breaks from the subject", () => {
    const email = renderAuthEmail("verify-email", {
      appName: "<script>x</script>\r\nBcc: a@b.c",
      to: "user@example.com",
      url: "https://api.example.com/verify?token=a&b=<c>",
    });

    expect(email.html).not.toContain("<script>");
    expect(email.html).toContain("&lt;script&gt;");
    expect(email.html).toContain('href="https://api.example.com/verify?token=a&amp;b=&lt;c&gt;"');
    expect(email.subject).not.toMatch(/[\r\n]/);
  });

  it("only links to http(s)", () => {
    expect(() =>
      renderAuthEmail("reset-password", { appName: "App", to: "a@b.c", url: "javascript:alert(1)" })
    ).toThrow("Auth emails only link to http(s) URLs");
  });
});

describe("auth request log", () => {
  it("logs every auth path as the base path, since some hold a token", async () => {
    const app = withEnv(VALID_ENV, () => createApp());
    const lines: Record<string, unknown>[] = [];
    const isLevelEnabled = spyOn(internalLogger, "isLevelEnabled").mockReturnValue(true);
    const child = spyOn(internalLogger, "child").mockReturnValue(
      pino({ level: "info" }, { write: (line: string) => lines.push(JSON.parse(line)) })
    );
    try {
      await app.handle(new Request("http://localhost/api/auth/reset-password/secret-token"));
    } finally {
      isLevelEnabled.mockRestore();
      child.mockRestore();
    }

    expect(lines.map((line) => line.path)).toContain("/api/auth/*");
    expect(JSON.stringify(lines)).not.toContain("secret-token");
  });
});

describe("generated auth schema", () => {
  it("passes the schema check, plugin tables included", async () => {
    const authConfig = { emailAndPassword: true, plugins: [twoFactor()] } as const;
    const folder = await mkdtemp(join(import.meta.dir, ".generated-"));
    try {
      const path = join(folder, "auth-schema.ts");
      await Bun.write(path, renderAuthSchema(defineAuth(authConfig).tables(), "#lyn/db"));
      const generated = await import(path);

      withEnv(VALID_ENV, () => {
        expect(() => createApp(authConfig, {}, generated)).not.toThrow();
      });
      expect(Object.keys(generated)).toContain("twoFactor");
    } finally {
      await rm(folder, { recursive: true, force: true });
    }
  });
});
