import { ConvexCredentials } from "@convex-dev/auth/providers/ConvexCredentials";
import { createAccount, retrieveAccount } from "@convex-dev/auth/server";
import { internal } from "../_generated/api";
import type { Id } from "../_generated/dataModel";

/**
 * The shape `loginPin.findAccountByPin` resolves to.
 *
 * Declared explicitly so the provider's generic inference does not have to walk
 * back through `_generated/api` — `auth.ts` registers this provider and
 * `api.d.ts` re-exports `auth.ts`, so relying on that inference makes the type
 * circular.
 */
type PinAccount = {
  userId: Id<"users">;
  email: string | null;
  name: string | null;
  image: string | null;
} | null;

/**
 * pin-auth — sign in with the account's own 4-digit PIN.
 *
 * The second half of dual authentication: an account is reachable with EITHER
 * its email (OTP) OR its 4-digit PIN, and both grant complete access to the one
 * user row that owns the account.
 *
 * Identity safety:
 *  - `authorize` receives an *action* context (no `db`), so the PIN is resolved
 *    through the internal-only query `loginPin.findAccountByPin`, which matches
 *    against `users.loginPinHash` (salted SHA-256). Only the account whose PIN
 *    actually matches can be found, and the query is never client-exposed.
 *  - The provider account id is the target user's own `_id`, making a `pin-auth`
 *    account a permanent pointer at that user. `createAccount` runs once, with
 *    `shouldLinkViaEmail` so it links to the existing user rather than spawning
 *    a duplicate row.
 *  - No `secret` is stored: the PIN lives (hashed) on the user row, so changing
 *    the PIN never invalidates this provider link.
 *  - Accounts without an email cannot be linked safely, so PIN sign-in is
 *    refused for them instead of silently creating a second identity.
 */
export const pinAuth = ConvexCredentials({
  id: "pin-auth",
  authorize: async (credentials, ctx): Promise<{ userId: Id<"users"> } | null> => {
    const pin = String(credentials.pin ?? "").trim();
    if (!/^\d{4}$/.test(pin)) {
      throw new Error("Enter your 4-digit PIN");
    }

    const found = (await ctx.runQuery(internal.loginPin.findAccountByPin, {
      pin,
    })) as PinAccount | null;
    if (!found) {
      throw new Error("That 4-digit PIN does not match any account");
    }
    if (typeof found !== "object" || found === null) {
      throw new Error("That 4-digit PIN does not match any account");
    }
    if (!found.email) {
      throw new Error(
        "This account has no email on file. Sign in with email first to attach a PIN.",
      );
    }

    const accountId = String(found.userId);

    let existing;
    try {
      existing = await retrieveAccount(ctx, {
        provider: "pin-auth",
        account: { id: accountId },
      });
    } catch (err) {
      throw new Error(
        err instanceof Error ? err.message : "Could not finish signing in.",
      );
    }
    if (existing) {
      return { userId: existing.user._id };
    }

    // Only include keys the account actually has (never `undefined` values).
    const profile: Record<string, string> = { email: found.email };
    if (found.name) profile.name = found.name;
    if (found.image) profile.image = found.image;

    let created;
    try {
      created = await createAccount(ctx, {
        provider: "pin-auth",
        account: { id: accountId },
        profile,
        // Links to the user that already owns this email instead of creating one.
        shouldLinkViaEmail: true,
      });
    } catch (err) {
      throw new Error(
        err instanceof Error ? err.message : "Could not finish signing in.",
      );
    }

    return { userId: created.user._id };
  },
});
