import { defineAuth } from "@rouret/lyn/auth";
import { sendEmail } from "./email";

export const authConfig = defineAuth({
  appName: "Feedback board",
  emailAndPassword: true,
  email: { send: sendEmail },
});
