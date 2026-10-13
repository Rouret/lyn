import { defineAuth } from "#lyn/auth";

export const authConfig = defineAuth({
  appName: "Lyn test",
  emailAndPassword: true,
  user: { additionalFields: { plan: { type: "string", defaultValue: "free", input: false } } },
});
