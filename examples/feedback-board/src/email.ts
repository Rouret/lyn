import { logger } from "@rouret/lyn";
import type { AuthEmail } from "@rouret/lyn/auth";

// Replace with your email provider (Resend, Postmark, SES…): this one only logs.
export const sendEmail = async ({ kind, to, subject, url }: AuthEmail) => {
  logger.info({ kind, to, subject, url }, "Auth email");
};
