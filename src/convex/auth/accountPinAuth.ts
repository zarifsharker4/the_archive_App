import { ConvexCredentials } from "@convex-dev/auth/providers/ConvexCredentials";
import { internal } from "../_generated/api";
import type { Id } from "../_generated/dataModel";

/**
 * A_ccount PIN — "Sign in with your A_ccount" (email + six-digit PIN).
 *
 * The normal way back into every app the owner ships. The PIN is bcrypt-checked
 * in `accountAuth.verifyPinForSignIn`, which also rate limits wrong attempts and
 * resolves (or links) the Archive account, so this provider only mints the
 * session for the account that check proved.
 *
 * There is deliberately no creation path here: an A_ccount can only be created
 * inside The Archive's own sign-up screen.
 */
export const accountPinAuth = ConvexCredentials({
  id: "account-pin",
  authorize: async (credentials, ctx): Promise<{ userId: Id<"users"> } | null> => {
    const email = String(credentials.email ?? "").trim().toLowerCase();
    const pin = String(credentials.pin ?? "").trim();
    // Shape mistakes are a plain failed sign-in, before any lookup.
    if (!email.includes("@") || !/^\d{6}$/.test(pin)) return null;

    const resolved = (await ctx.runAction(
      internal.accountAuth.verifyPinForSignIn,
      { email, pin },
    )) as { userId: Id<"users"> } | null;

    return resolved?.userId ? { userId: resolved.userId } : null;
  },
});
