/**
 * Client helpers for the Brevo 6-digit email-code sign-in.
 *
 * The credential is six digits typed straight into the app — there is no link
 * to open, so nothing can bounce between the inbox, `/auth` and the dashboard.
 * Everything security-relevant (issuing, hashing, expiry, single use, attempt
 * limits) lives on the server in `convex/emailOtp.ts`; this module only keeps
 * the UI consistent with it.
 */

/** The two distinct entry points on the auth screen. */
export type AuthMode = "signIn" | "signUp";

/** Brevo code length — six digits, exactly. */
export const OTP_LENGTH = 6;

/** Server-side resend cooldown (`convex/emailOtp.ts`), mirrored for the UI. */
export const OTP_RESEND_COOLDOWN_MS = 45_000;

/** Digits only, capped at six, so a pasted code never lands half-typed. */
export function normalizeOtpCode(raw: unknown): string {
  return String(raw ?? "")
    .replace(/\D/g, "")
    .slice(0, OTP_LENGTH);
}

/** Convex wraps thrown errors with request ids and stack lines — strip them. */
function cleanMessage(err: unknown): string {
  const message = err instanceof Error ? err.message : String(err ?? "");
  return message
    .split("\n")
    .map((line) => line.trim())
    .filter(
      (line) =>
        line.length > 0 &&
        !/^\[CONVEX/i.test(line) &&
        !/^\[Request ID/i.test(line) &&
        !/^(Server Error|Called by client)$/i.test(line) &&
        !/^at\s/.test(line),
    )
    .join(" ")
    .replace(/^(Uncaught\s+)?(ConvexError|Error):\s*/i, "")
    .trim();
}

/** A readable sentence for a failed verification attempt. */
export function otpErrorMessage(err: unknown): string {
  const message = cleanMessage(err);
  if (/BREVO_API_KEY|not configured/i.test(message)) {
    return "Email delivery is not configured yet. Ask the Dungeon Master to add the Brevo key.";
  }
  if (/Brevo rejected/i.test(message)) {
    return "Hawkins Lab could not send that email. Try again in a moment.";
  }
  return message.slice(0, 280) || "That code did not work. Try again.";
}
