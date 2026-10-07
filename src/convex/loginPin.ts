import { v } from "convex/values";
import { internalQuery, mutation, query } from "./_generated/server";
import { OWNER_TAG } from "./referrals";
import { pinHashMatches, requireUser } from "./util";

/**
 * The account's 4-digit *login* PIN — the second way into an account.
 *
 * Distinct from the other 4-digit codes in the app:
 *  - `proPinHash`   gates Pro mode (the Upside Down overlay)
 *  - `dailyPinHash` is the owner's broadcast PIN for Premium redemption
 *  - `loginPinHash` is a full sign-in credential, matched by the `pin-auth`
 *                   Convex Auth provider (see `convex/auth/pinAuth.ts`)
 *
 * Only the salted hash is ever stored or sent: the client hashes in-browser
 * with `lib/pin.ts#makePinHash`, so the plaintext PIN never leaves the device.
 */

/** Has this account set its login PIN? Drives the mandatory setup modal. */
export const loginPinStatus = query({
  args: {},
  handler: async (ctx) => {
    const { user } = await requireUser(ctx);
    return {
      hasPin: !!user.loginPinHash,
      setAt: user.loginPinSetAt ?? null,
      // PIN sign-in links through the account email, so it is only usable
      // once the account actually has one on file.
      canUsePin: !!user.email && !user.isAnonymous,
      // A @guest session has no identity to attach a credential to, so the
      // setup modal never interrupts it.
      isAnonymous: !!user.isAnonymous,
      email: user.email ?? null,
    };
  },
});

/**
 * Internal-only lookup used by the `pin-auth` Convex Auth provider.
 *
 * NEVER expose this to clients: it turns a 4-digit PIN into an account
 * identity, which is exactly the credential PIN sign-in trades on. Salted
 * hashes cannot be indexed, so the match is a bounded scan; this only runs on
 * a PIN sign-in attempt.
 */
export const findAccountByPin = internalQuery({
  args: { pin: v.string() },
  handler: async (ctx, { pin }) => {
    if (!/^\d{4}$/.test(pin)) return null;
    const users = await ctx.db.query("users").take(5000);
    const matches = users.filter(
      (u) => !!u.loginPinHash && !u.quarantined && pinHashMatches(u.loginPinHash, pin),
    );
    if (matches.length === 0) return null;
    // Salts are per-account, so two accounts can legitimately hold the same
    // digits. The master owner always wins a collision, which is what makes
    // the owner's PIN a guaranteed way back into their own account.
    const match = matches.find((u) => u.tag === OWNER_TAG) ?? matches[0];
    return {
      userId: match._id,
      email: match.email ?? null,
      name: match.name ?? null,
      image: match.image ?? null,
    };
  },
});

/** Create or rotate the account's 4-digit login PIN. */
export const setLoginPin = mutation({
  args: { pinHash: v.string() },
  handler: async (ctx, { pinHash }) => {
    const { userId, user } = await requireUser(ctx);
    if (!/^[0-9a-f]{8}\$[0-9a-f]{64}$/.test(pinHash)) {
      throw new Error("Malformed PIN hash");
    }
    if (!user.email) {
      throw new Error(
        "Add an email to this account before setting a login PIN — the PIN is matched through it.",
      );
    }
    await ctx.db.patch(userId, {
      loginPinHash: pinHash,
      loginPinSetAt: Date.now(),
    });
    return { ok: true, setAt: Date.now() };
  },
});
