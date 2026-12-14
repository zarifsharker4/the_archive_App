import { ConvexCredentials } from "@convex-dev/auth/providers/ConvexCredentials";
import { v } from "convex/values";
import { internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";

/**
 * email-pin — the session provider for the e-mail methods that remain:
 *
 *   • a verified six-digit e-mail code (`challengeId` + `otpCode`), and
 *   • a single-use sign-in link (`magicToken`).
 *
 * Both credentials were generated, hashed, expired and single-used on the
 * server; this provider only forwards them to the module that proves them and
 * returns the account. The provider id stays `email-pin` because every stored
 * auth account is keyed by it.
 *
 * REMOVED: the email + password + Secret Word way in (a four-digit PIN plus a
 * Secret Word). Its form, its copy, its `emailAccountStatus` lookup, its
 * `setupCredentials` mutation, its `resolveEmailCredentials` mutation and its
 * branch below are gone. Nothing points at it any more, and a request that
 * carries those fields is refused like any other malformed sign-in.
 */

const PROVIDER = "email-pin";

/** Case- and whitespace-insensitive email, as stored everywhere else. */
export function normalizeEmail(raw: unknown): string {
  return String(raw ?? "").trim().toLowerCase();
}

/**
 * The e-mail sign-in provider.
 *
 * A wrong or expired code, or a spent link, returns `null`, which Convex Auth
 * reports as a failed sign-in. The screen turns that into one plain sentence
 * with the next step.
 */
export const emailPinAuth = ConvexCredentials({
  id: PROVIDER,
  authorize: async (credentials, ctx): Promise<{ userId: Id<"users"> } | null> => {
    // ── Passwordless branch: a sign-in link ─────────────────────────────
    const magicToken = String(credentials.magicToken ?? "").trim();
    if (magicToken) {
      if (magicToken.length < 16) return null;
      const consumed = (await ctx.runMutation(
        internal.magicLink.consumeMagicLink,
        { token: magicToken },
      )) as { userId: Id<"users"> | null } | null;
      return consumed?.userId ? { userId: consumed.userId } : null;
    }

    // ── Passwordless branch: a verified e-mail code ─────────────────────
    // A malformed shape returns `null` (a plain failed sign-in) instead of
    // throwing, so a crafted request cannot tell "no such code" from
    // "bad request".
    const otpCode = String(credentials.otpCode ?? "").trim();
    if (otpCode) {
      const otpEmail = normalizeEmail(credentials.email);
      const challengeId = String(credentials.challengeId ?? "").trim();
      if (
        !otpEmail.includes("@") ||
        !challengeId ||
        !/^\d{4,10}$/.test(otpCode)
      ) {
        return null;
      }
      const resolved = (await ctx.runMutation(
        internal.emailOtpAuth.verifyAndResolveUser,
        { email: otpEmail, challengeId, code: otpCode },
      )) as { userId: Id<"users"> } | null;
      return resolved?.userId ? { userId: resolved.userId } : null;
    }

    // Anything else is not a way in. The removed password + Secret Word
    // credential lands here.
    return null;
  },
});
