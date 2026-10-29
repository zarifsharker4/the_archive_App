import { internalAction } from "../_generated/server";

/**
 * Authentication mail — built-in development transport only.
 *
 * Resend and the external email gateway were removed permanently from this
 * backend: no external email API key exists or is ever read. Every code that
 * used to leave this deployment over an HTTP transport (email-OTP sign-in and
 * the tag sign-in mail) is now delivered by the built-in provider in
 * `auth/DevEmailOTP.ts`, which writes the 6-digit code to this deployment's
 * Convex logs. `sendAuthCode` stays as the shared entry point so the
 * tag-first flow (`auth/tagAuth.ts`) emits through the same branded line as
 * the email-otp provider — one source of truth, no external calls.
 */

/** The one and only sender display name. Byte-identical to `src/lib/brand.ts`. */
export const AUTH_EMAIL_SENDER_NAME = "Hawkins Lab - The Archive";

const AUTH_EMAIL_SUBJECT = `${AUTH_EMAIL_SENDER_NAME} sign-in code`;

/**
 * Deliver (in built-in development mode: log) a sign-in code to an address.
 *
 * The branded letterhead badge lives in `public/the-archive-badge.svg` (the
 * dark 512x512 "THE ARCHIVE" emblem) whenever a real transport is re-attached
 * in the future; in the current built-in mode the code only needs the log line.
 */
export async function sendAuthCode(email: string, token: string): Promise<void> {
  console.info(
    `[AUTH MAIL] ${AUTH_EMAIL_SENDER_NAME} sign-in code for ${email}: ${token}`,
  );
}

/**
 * Diagnostic action — reports which transport is wired up and the branded
 * identity. Never sends mail and never returns a secret:
 *
 *   npx convex run auth/emailOtp:emailTransportInfo
 */
export const emailTransportInfo = internalAction({
  args: {},
  handler: async () => {
    return {
      senderName: AUTH_EMAIL_SENDER_NAME,
      subject: AUTH_EMAIL_SUBJECT,
      transport: "dev-log" as const,
      externalEmailApisConfigured: false,
    };
  },
});
