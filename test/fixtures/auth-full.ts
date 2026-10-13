import { defineAuth } from "#lyn/auth";

export const fullAuthConfig = {
  emailAndPassword: true,
  magicLink: true,
  emailOtp: true,
  bearer: true,
  twoFactor: true,
  organization: { invitationURL: "http://localhost:3000/invite" },
  admin: true,
  apiKey: true,
  passkey: true,
  jwt: true,
  rateLimitStorage: "database",
} as const;

export const fullAuth = defineAuth(fullAuthConfig);
