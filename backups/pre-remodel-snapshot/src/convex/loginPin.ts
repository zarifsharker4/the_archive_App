import { v } from "convex/values";
import { internalQuery, mutation, query } from "./_generated/server";
import { isOwnerTag, pinHashMatches, pinLookup, requireUser } from "./util";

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
 * identity, which is exactly the credential PIN sign-in trades on.
 *
 * Lookup order:
 *  1. `by_loginPinLookup` — one index hit on the unsalted digest the client
 *     sends with the PIN. This is the hot path and skips the table scan
 *     entirely for every account whose PIN was set after the digest shipped.
 *  2. A single bounded scan, only when the index found nothing, so accounts
 *     carrying a PIN from before the digest existed still sign in.
 * The salted `loginPinHash` verifies in both paths; the digest only narrows
 * the candidate set.
 */
export const findAccountByPin = internalQuery({
  args: { pin: v.string() },
  handler: async (ctx, { pin }) => {
    if (!/^\d{4}$/.test(pin)) return null;

    const verified = <T extends { loginPinHash?: string; quarantined?: boolean }>(
      rows: T[],
    ): T[] =>
      rows.filter(
        (u) =>
          !!u.loginPinHash &&
          !u.quarantined &&
          pinHashMatches(u.loginPinHash, pin),
      );

    const indexed = await ctx.db
      .query("users")
      .withIndex("by_loginPinLookup", (q) =>
        q.eq("loginPinLookup", pinLookup(pin)),
      )
      .take(25);

    let matches = verified(indexed);
    if (matches.length === 0) {
      // Legacy rows only: no digest was ever written for them.
      const users = await ctx.db.query("users").take(5000);
      matches = verified(users);
    }
    if (matches.length === 0) return null;
    // Salts are per-account, so two accounts can legitimately hold the same
    // digits. The Dungeon Master always wins a collision, which is what makes
    // the owner's PIN a guaranteed way back into their own account.
    const match = matches.find((u) => isOwnerTag(u.tag)) ?? matches[0];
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
  args: {
    pinHash: v.string(),
    // Unsalted index digest (`lib/pin.ts#makePinLookup`). Optional so an older
    // client still works — the account then just falls back to the scan path.
    lookup: v.optional(v.string()),
  },
  handler: async (ctx, { pinHash, lookup }) => {
    const { userId, user } = await requireUser(ctx);
    if (!/^[0-9a-f]{8}\$[0-9a-f]{64}$/.test(pinHash)) {
      throw new Error("Malformed PIN hash");
    }
    if (lookup !== undefined && !/^[0-9a-f]{64}$/.test(lookup)) {
      throw new Error("Malformed PIN lookup");
    }
    if (!user.email) {
      throw new Error(
        "Add an email to this account before setting a login PIN — the PIN is matched through it.",
      );
    }
    await ctx.db.patch(userId, {
      loginPinHash: pinHash,
      loginPinSetAt: Date.now(),
      loginPinLookup: lookup,
    });
    return { ok: true, setAt: Date.now() };
  },
});
