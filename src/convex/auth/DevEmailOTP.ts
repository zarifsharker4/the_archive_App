import { ConvexCredentials } from "@convex-dev/auth/providers/ConvexCredentials";
import { createAccount, retrieveAccount } from "@convex-dev/auth/server";
import { internal } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import { DELIVERY_FAILED, sendAuthCode } from "./emailOtp";
import { cleanAuthError } from "./cleanError";
import { isOwnerEmail } from "../util";

/**
 * The app's email-OTP provider.
 *
 * The provider id is "email-otp" — the exact id the frontend (`src/pages/Auth.tsx`)
 * signs in with — so the client needs no change, and existing accounts keep
 * resolving: `@convex-dev/auth`'s Email helper keyed its account rows on the
 * same lower-cased address, which is the id used here.
 *
 * Why a credentials provider instead of the Email helper: the helper stores its
 * own code but exposes no hook for rate limiting or attempt caps. This provider
 * delegates both to `authEmailOtp.issueCode` / `verifyCode`, so the deployment
 * owns the 15-minute expiry, the 60-second resend cooldown, the 5-per-hour
 * ceiling per address and the five-attempt budget per code. The code itself is
 * mailed only by `sendAuthCode` through EmailJS.
 *
 * Flow:
 *   signIn("email-otp", { email })        → issue + mail a code, no session
 *   signIn("email-otp", { email, code })  → verify, then create/link the account
 *
 * Every error is a short, user-facing sentence. Provider responses and stacks
 * are logged server-side by `sendAuthCode` and never forwarded to the client.
 */
export const devEmailOtp = ConvexCredentials({
  id: "email-otp",
  authorize: async (
    credentials,
    ctx,
  ): Promise<{ userId: Id<"users"> } | null> => {
    const email = String(credentials.email ?? "")
      .trim()
      .toLowerCase();
    if (!email) throw new Error("Enter your email address first.");

    const rawCode =
      typeof credentials.code === "string" ? credentials.code.trim() : "";

    // ── Step 1: issue a fresh code and deliver it ──────────────────────────
    if (!rawCode) {
      let issued: { code: string; expiresAt: number };
      try {
        issued = await ctx.runMutation(internal.authEmailOtp.issueCode, {
          email,
        });
      } catch (error) {
        // Rate limits and validation arrive as ConvexError already; keep their
        // sentence and drop any wrapper or stack frame.
        throw cleanAuthError(
          error,
          "Could not issue a verification code. Try again.",
        );
      }

      try {
        await sendAuthCode(email, issued.code);
      } catch {
        // An undelivered code must never stay usable. The transport has
        // already logged the provider detail server-side; the browser gets one
        // neutral sentence — never a key name, request id or stack trace.
        await ctx.runMutation(internal.authEmailOtp.discardUnsentCode, {
          email,
        });
        throw new Error(DELIVERY_FAILED);
      }

      // No session yet — the client moves to the code step.
      return null;
    }

    // ── Step 2: verify and open the session ────────────────────────────────
    if (!/^\d{6}$/.test(rawCode)) {
      throw new Error("Enter the 6-digit code from the email.");
    }
    try {
      await ctx.runMutation(internal.authEmailOtp.verifyCode, {
        email,
        code: rawCode,
      });
    } catch (error) {
      throw cleanAuthError(
        error,
        "That code did not work. Check it and try again.",
      );
    }

    // An authorized Dungeon Master address must land ON the canonical owner
    // row, not on a fresh tagless twin. Binding the provider account before
    // the lookup below makes `retrieveAccount` resolve the owner row for
    // either authorized inbox, so both carry full override privileges without
    // competing for the @tag.
    if (isOwnerEmail(email)) {
      try {
        await ctx.runMutation(internal.masterProvision.bindOwnerEmail, {
          email,
        });
      } catch (error) {
        console.error(
          "[auth] Dungeon Master email binding failed:",
          error instanceof Error ? error.message : String(error),
        );
        throw new Error(
          "Could not open the Dungeon Master account. Please try again.",
        );
      }
    }

    // A verified email is a proven identity. Reuse the existing
    // `email-otp` account when there is one; otherwise create it, linking to
    // an existing user row with the same address (so a password/Google sign-up
    // is never duplicated by an email-code sign-in).
    const existing = await retrieveAccount(ctx, {
      provider: "email-otp",
      account: { id: email },
    });
    if (existing) return { userId: existing.user._id };

    const created = await createAccount(ctx, {
      provider: "email-otp",
      account: { id: email },
      profile: { email },
      shouldLinkViaEmail: true,
    });
    return { userId: created.user._id };
  },
});
