import { Email } from "@convex-dev/auth/providers/Email";
import { RandomReader, generateRandomString } from "@oslojs/crypto/random";

/**
 * The app's built-in email OTP transport.
 *
 * Every external email API (Resend, the freebuff gateway) was removed
 * permanently from the backend. This provider never sends outbound mail: it
 * delivers every 6-digit sign-in code (15-minute expiry) directly to this
 * deployment's Convex logs under the permanent branded sender name.
 *
 * The id is "email-otp" — the exact id the frontend (`src/pages/Auth.tsx`)
 * already signs in with, so no client-side change is required.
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
    console.info(`[DEV EMAIL OTP] code for ${identifier}: ${token}`);
  },
});
