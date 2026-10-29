import { Email } from "@convex-dev/auth/providers/Email";
import { RandomReader, generateRandomString } from "@oslojs/crypto/random";

/**
 * Development-only email OTP provider — never send email in production.
 *
 * Mirrors the production `emailOtp` provider shape (id + 6-digit code, 15 min)
 * but implements `sendVerificationRequest` by logging the code to Convex logs
 * instead of sending it through any email transport.  Required so the OTP
 * verification path can be exercised end-to-end without a real email API key.
 *
 * Production note: in production this file must NOT be registered.  Keep it
 * out of `convex/auth.ts` in production and only expose the real
 * `emailOtp` provider there.  This file exists solely so the email-login path
 * is testable before a real `RESEND_API_KEY` is wired up.
 */
export const devEmailOtp = Email({
  id: "email-otp-dev",
  maxAge: 60 * 15,
  async generateVerificationToken() {
    const random: RandomReader = {
      read(bytes: Uint8Array) {
        crypto.getRandomValues(bytes);
      },
    };
    return generateRandomString(random, "0123456789", 6);
  },
  async sendVerificationRequest({ identifier, token }) {
    console.info(`[DEV EMAIL OTP] code for ${identifier}: ${token}`);
  },
});
