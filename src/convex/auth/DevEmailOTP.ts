import { ConvexCredentials } from "@convex-dev/auth/providers/ConvexCredentials";
import { createAccount, retrieveAccount } from "@convex-dev/auth/server";
import { internal } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import { sendAuthCode } from "./emailOtp";

/**
 * The app's email-OTP provider.
 *
 * The provider id is "email-otp" — the exact id the frontend
 * (`src/pages/Auth.tsx`) signs in with — so the client needs no change, and
 * existing accounts keep resolving: `@convex-dev/auth`'s Email helper keyed its
 * account rows on the same lower-cased address, which is the id used here.
 *
 * Why a credentials provider instead of the Email helper: the helper stores its
 * own code but exposes no hook for rate limiting or attempt caps. This provider
 * delegates both to `authEmailOtp.issueCode` / `verifyCode`, so the deployment
 * owns the 15-minute expiry, the 60-second resend cooldown, the 5-per-hour
 * ceiling per address and the five-attempt budget per code.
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
    if (!rawCode) {
      // ── Step 1: issue a fresh code and deliver it ─────────────────────
      let issued: { code: string; expiresAt: number };
      try {
        issued = await ctx.runMutation(internal.authEmailOtp.issueCode, {
          email,
        });
      } catch (error) {
        // Rate limits and validation arrive as ConvexError already; rethrow
        // their message without the internal wrapping.
        throw new Error(
          error instanceof Error
            ? error.message
            : "Could not issue a verification code. Try again.",
        );
      }

      try {
        await sendAuthCode(email, issued.code);
      } catch (error) {
        // Never leave an undelivered code usable, and never surface the
        // transport's raw body: the sender/config hint is actionable, a stack
        // is not.
        await ctx.runMutation(internal.authEmailOtp.discardUnsentCode, {
          email,
        });
        const message =
          error instanceof Error ? error.message : "The verification email could not be sent.";
        if (/not configured|RESEND_API_KEY|VLY_INTEGRATION_KEY|EMAIL_FROM/i.test(message)) {
          throw new Error(
            "Sign-in email is not configured on this deployment yet. Add RESEND_API_KEY " +
              "(plus EMAIL_FROM on a verified domain) to the Convex environment, then try again.",
          );
        }
        throw new Error(
          "We could not deliver the verification email right now. Please try again in a moment.",
        );
      }

      // No session yet — the client moves to the code step.
      return null;
    }

    // ── Step 2: verify and open the session ──────────────────────────────
    if (!/^\d{6}$/.test(rawCode)) {
      throw new Error("Enter the 6-digit code from the email.");
    }
    try {
      await ctx.runMutation(internal.authEmailOtp.verifyCode, {
        email,
        code: rawCode,
      });
    } catch (error) {
      throw new Error(
        error instanceof Error
          ? error.message
          : "That code did not work. Check it and try again.",
      );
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
