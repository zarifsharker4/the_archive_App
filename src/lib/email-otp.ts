/**
 * Client helpers for the e-mail OTP screen.
 *
 * The server owns every decision (generation, hashing, expiry, cooldown,
 * single use); this module only mirrors the numbers the UI renders and formats
 * errors into sentences a person can act on.
 */

import { errorMessage } from "./convex-error";

/** Digits in one code. Mirrors `EMAIL_OTP_CODE_LENGTH` on the server. */
export const EMAIL_OTP_CODE_LENGTH = 6;

/** Minutes a code stays valid. Mirrors `EMAIL_OTP_EXPIRES_MINUTES`. */
export const EMAIL_OTP_EXPIRES_MINUTES = 10;

/** Seconds between two sends for one address. Mirrors the server cooldown. */
export const EMAIL_OTP_RESEND_SECONDS = 45;

/**
 * Deployment ID of the dedicated Archive e-mail account's Apps Script web app.
 *
 * Recorded here as well as on the server so the number a reviewer checks
 * against the Google Apps Script console is greppable from the client too. The
 * web app URL is built from it in `src/convex/emailOtpSend.ts`.
 */
export const EMAIL_OTP_DEPLOYMENT_ID =
  "AKfycbxClyPXnDkDkW19y7llIIWU9bwlMEZW5gRYCNLzQKJdRdkKImPyf8quwIT70lsM6YbqnA";

/** Web app URL the sender posts to (unless `OTP_WEB_APP_URL` overrides it). */
export const EMAIL_OTP_WEB_APP_URL = `https://script.google.com/macros/s/${EMAIL_OTP_DEPLOYMENT_ID}/exec`;

/** Case- and whitespace-insensitive address, matching the server. */
export function normalizeOtpEmail(value: string): string {
  return value.trim().toLowerCase();
}

/** True when the typed value is exactly one full code. */
export function isCompleteOtpCode(value: string): boolean {
  return new RegExp(`^\\d{${EMAIL_OTP_CODE_LENGTH}}$`).test(value.trim());
}

/** Keep only digits and clamp to the code length, for the OTP field. */
export function sanitizeOtpCode(value: string): string {
  return value.replace(/\D/g, "").slice(0, EMAIL_OTP_CODE_LENGTH);
}

/** `m:ss` for a countdown in seconds; `0:00` when it has run out. */
export function formatOtpClock(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(totalSeconds));
  const minutes = Math.floor(safe / 60);
  const seconds = safe % 60;
  return `${minutes}:${String(seconds).padStart(2, "0")}`;
}

/** Whole seconds between now and a future timestamp, floored at zero. */
export function secondsUntil(timestamp: number | null, now = Date.now()): number {
  if (!timestamp) return 0;
  return Math.max(0, Math.ceil((timestamp - now) / 1000));
}

/**
 * The sentence to show for a failed send or verify.
 *
 * `ConvexError.data` survives production redaction, so the server's own wording
 * (cooldown, expired, wrong code, unreachable sender) reaches the panel instead
 * of a generic "Server Error".
 */
export function emailOtpErrorMessage(
  error: unknown,
  fallback = "That did not work. Check your connection and try again.",
): string {
  return errorMessage(error, fallback);
}
