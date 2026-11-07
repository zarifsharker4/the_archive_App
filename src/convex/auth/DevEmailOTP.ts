import { Email } from "@convex-dev/auth/providers/Email";
import { RandomReader, generateRandomString } from "@oslojs/crypto/random";
import { sendAuthCode } from "./emailOtp";

/**
 * The app's email-OTP provider.
 *
 * The provider id is "email-otp" — the exact id the frontend
 * (`src/pages/Auth.tsx`) signs in with — so the client needs no change.
 *
 * Every 6-digit code (15-minute expiry) is delivered through `sendAuthCode`,
 * which sends the branded "The Archive" verification mail via Resend (or the
 * integrations gateway fallback). The file keeps its `devEmailOtp` export name
 * because `convex/auth.ts` registers it under that name.
 */
export const devEmailOtp = Email({
  id: "email-otp",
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
    await sendAuthCode(identifier, token);
  },
});
