import { v } from "convex/values";
import { Doc } from "./_generated/dataModel";
import { internalMutation } from "./_generated/server";
import { findOwnerUser, isGuestUser, isOwnerTag, makePinHash, pinLookup } from "./util";
import { randomDailyPin, makeDailyPinHash, randomToken } from "./referrals";

/**
 * Server-side Pro-state recovery (Sector 3 — Emergency reset & Pro purge).
 *
 * These are `internalMutation`s: only the Convex CLI or server-side callers
 * can run them, never a browser. They exist for the exact moments when stale
 * or corrupted entitlement rows block an account from redeeming afresh:
 *
 *   # Purge only broken/stale rows (guests holding Pro, revoked + active
 *   # double-state rows, refs to dead accounts). Safe by default.
 *   bun convex run proRecovery:purgeStaleProStates '{}'
 *
 *   # Full wipe: clear every Pro/Premium marker on every non-owner account so
 *   # everyone re-acquires Pro from scratch (new referral token or daily PIN).
 *   bun convex run proRecovery:purgeStaleProStates '{"scope":"all"}'
 *
 *   # Unlock the forgotten-Dungeon Master-PIN bottleneck: clear the owner's Pro
 *   # PIN (they can set a new one on next Pro entry) and optionally re-bind a
 *   # fresh 4-digit login PIN from the CLI.
 *   bun convex run proRecovery:resetOwnerPins '{"proPin":true}'
 *   bun convex run proRecovery:resetOwnerPins '{"loginPin":"0000"}'
 *
 * None of these touch uploaded music masters, cloud storage files or any other
 * content table — only entitlement fields on the users table.
 */

/** Result rows are reported as plain ids/tags, never full records. */
type PurgedRow = { userId: string; tag: string | null; reason: string };

export const purgeStaleProStates = internalMutation({
  args: { scope: v.optional(v.union(v.literal("stale"), v.literal("all"))) },
  handler: async (ctx, { scope }) => {
    const selected = scope ?? "stale";
    const owner = await findOwnerUser(ctx.db);
    const purged: PurgedRow[] = [];

    const users = await ctx.db.query("users").collect();
    for (const user of users) {
      const patch: Partial<Doc<"users">> = {};
      const reasons: string[] = [];

      // Guests are throwaway identities, so a permanent Pro flag on one is
      // corruption. A day-scoped PIN grant (proExpiresAt in the future) is
      // legitimate and is left alone.
      const guestGrantIsTemporary =
        typeof user.proExpiresAt === "number" && user.proExpiresAt > Date.now();
      if (
        isGuestUser(user) &&
        !guestGrantIsTemporary &&
        (user.proUnlocked || user.proPinHash || user.premiumRevokedAt)
      ) {
        patch.proUnlocked = false;
        patch.proPinHash = undefined;
        patch.premiumRevokedAt = undefined;
        patch.proExpiresAt = undefined;
        patch.proMode = undefined;
        patch.proSource = undefined;
        patch.proGrantedAt = undefined;
        reasons.push("guest-held permanent Pro state");
      }

      // Revoked + active at once is an impossible double state.
      if (user.proUnlocked && user.premiumRevokedAt) {
        patch.proUnlocked = false;
        patch.proExpiresAt = undefined;
        patch.proMode = undefined;
        patch.proSource = undefined;
        patch.proGrantedAt = undefined;
        reasons.push("revoked-yet-active Pro state");
      }

      // In the "all" scope every non-owner, non-master-tag account starts
      // clean: no proUnlocked, no revocation marker, no stored Pro PIN. They
      // re-acquire Pro with the next fresh referral token or daily PIN.
      if (
        selected === "all" &&
        owner &&
        user._id !== owner._id &&
        !isOwnerTag(user.tag) &&
        (user.proUnlocked || user.proPinHash || user.premiumRevokedAt)
      ) {
        patch.proUnlocked = false;
        patch.proPinHash = undefined;
        patch.premiumRevokedAt = undefined;
        patch.proExpiresAt = undefined;
        patch.proMode = undefined;
        patch.proSource = undefined;
        patch.proGrantedAt = undefined;
        reasons.push("scope=all wipe");
      }

      if (reasons.length > 0 && Object.keys(patch).length > 0) {
        await ctx.db.patch(user._id, patch);
        purged.push({ userId: String(user._id), tag: user.tag ?? null, reason: reasons.join(", ") });
      }
    }

    return {
      scope: selected,
      purged: purged.length,
      rows: purged,
      note:
        selected === "all"
          ? "Every non-owner Pro/Premium marker cleared. Accounts redeem new Pro permissions from scratch."
          : "Only stale/corrupt rows were cleaned. Use {\"scope\":\"all\"} for a full Pro purge.",
    };
  },
});

/**
 * Dungeon Master PIN recovery. The owner is deliberately excluded from the
 * client-facing `referrals.masterResetUserPins` (nobody should be able to
 * strip the owner's own access through the app), so the forgotten-owner-PIN
 * bottleneck is broken here instead — from the CLI only.
 */
export const resetOwnerPins = internalMutation({
  args: {
    proPin: v.optional(v.boolean()),
    loginPin: v.optional(v.string()),
    dailyPin: v.optional(v.boolean()),
  },
  handler: async (ctx, { proPin, loginPin, dailyPin }) => {
    if (!proPin && !loginPin && !dailyPin) {
      return {
        ok: false,
        note: 'Nothing requested. Pass {"proPin":true} and/or {"loginPin":"1234"} and/or {"dailyPin":true}.',
      };
    }

    const owner = await findOwnerUser(ctx.db);
    if (!owner) {
      // No owner row is signed in yet — nothing can be patched fail-safely.
      return {
        ok: false,
        note: "No account holds the Dungeon Master identity yet. Sign in with the owner address first.",
      };
    }

    const cleared: string[] = [];
    if (proPin && owner.proPinHash) {
      await ctx.db.patch(owner._id, { proPinHash: undefined });
      cleared.push("proPin");
    }
    if (loginPin) {
      if (!/^\d{4}$/.test(loginPin)) {
        return { ok: false, note: "The login PIN must be exactly 4 digits." };
      }
      const salt = randomToken().slice(0, 8);
      await ctx.db.patch(owner._id, {
        loginPinHash: makePinHash(salt, loginPin),
        loginPinSetAt: Date.now(),
        loginPinLookup: pinLookup(loginPin),
      });
      cleared.push("loginPin");
    }
    if (dailyPin) {
      // Rotate the broadcast PIN server-side so a fresh unknown number is
      // immediately active and the old one expires with the day.
      const pin = randomDailyPin();
      await ctx.db.patch(owner._id, {
        dailyPinHash: makeDailyPinHash(pin),
        dailyPinLastRotated: Date.now(),
      });
      cleared.push("dailyPin");
    }

    return {
      ok: cleared.length > 0,
      owner: { userId: String(owner._id), tag: owner.tag ?? null },
      cleared,
      note:
        cleared.length > 0
          ? "Owner PIN state updated: " + cleared.join(", ") + "."
          : "Nothing to clear — the owner row had no matching PIN state.",
    };
  },
});
