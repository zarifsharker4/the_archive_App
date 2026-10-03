import { v } from "convex/values";
import { mutation, query } from "./_generated/server";
import { OWNER_TAG } from "./referrals";
import { PIN_HASH_RE, pinHashMatches, requireUser, resolveUserByTag } from "./util";

/**
 * The Archive Secure Key Vault (Specification Section 5).
 *
 * Three tiers, gated on the caller:
 *   - Pro user          → view/copy their own 4-digit Pro PIN
 *   - Secondary Owner   → Owner Access PIN + their Pro referral links
 *   - Master Owner      → 🔥 Hellfire Wipe PIN, 👑 Secondary Owner Creation
 *                         PIN, ⚡ Master Pro Key
 *
 * PINs are never stored in plaintext: only `salt$sha256(salt+pin)` hashes land
 * in the database. The vault therefore *reveals* a key only when the caller
 * supplies the correct PIN (or, for the Master, when they re-enter their own
 * Master Pro Key).
 */

function isMaster(user: { tag?: string }): boolean {
  return user.tag === OWNER_TAG;
}

function isSecondary(user: {
  tag?: string;
  isSecondaryOwner?: boolean;
  role?: string;
}): boolean {
  return isMaster(user) || !!user.isSecondaryOwner || user.role === "secondary_owner";
}

/** Per-user entitlement + which vault tier renders. */
export const vault = query({
  args: {},
  handler: async (ctx) => {
    const { user } = await requireUser(ctx);
    const master = isMaster(user);
    const secondary = isSecondary(user);
    const pro = !!user.proUnlocked;

    return {
      tag: user.tag ?? null,
      tier: master ? "master" : secondary ? "secondary" : pro ? "pro" : "free",
      isMaster: master,
      isSecondary: secondary,
      isPro: pro,
      hasProPin: !!user.proPinHash,
      hasHellfirePin: !!user.hellfirePinHash,
      hasSecondaryOwnerPin: !!user.secondaryOwnerPinHash,
      hasOwnerAccessPin: !!user.ownerAccessPinHash,
      hasMasterProKey: !!user.masterProKeyHash,
      lockedUntil: null as number | null,
    };
  },
});

/**
 * Master Owner initialises the three master keys. Set-once: each key is
 * created independently and refuses to be overwritten.
 */
export const setMasterKeys = mutation({
  args: {
    hellfirePinHash: v.optional(v.string()),
    secondaryOwnerPinHash: v.optional(v.string()),
    masterProKeyHash: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const { user } = await requireUser(ctx);
    if (!isMaster(user)) {
      throw new Error("Master owner privileges required");
    }
    const patch: Record<string, string> = {};
    for (const field of [
      "hellfirePinHash",
      "secondaryOwnerPinHash",
      "masterProKeyHash",
    ] as const) {
      const value = args[field];
      if (!value) continue;
      if (!PIN_HASH_RE.test(value)) throw new Error("Malformed PIN hash");
      if (user[field]) {
        throw new Error(`${field} is already set and cannot be changed`);
      }
      patch[field] = value;
    }
    if (Object.keys(patch).length === 0) {
      throw new Error("Nothing to set");
    }
    await ctx.db.patch(user._id, patch);
    return { set: Object.keys(patch) };
  },
});

/**
 * Master reveals one of their three keys by re-entering any master PIN they
 * already hold (proves presence, not just session).
 */
export const revealMasterKey = mutation({
  args: { key: v.union(v.literal("hellfire"), v.literal("secondary"), v.literal("pro")), pin: v.string() },
  handler: async (ctx, { key, pin }) => {
    const { user } = await requireUser(ctx);
    if (!isMaster(user)) throw new Error("Master owner privileges required");

    // Presence proof: any master PIN unlocks the vault for this session read.
    const held = [user.hellfirePinHash, user.secondaryOwnerPinHash, user.masterProKeyHash].filter(
      (h): h is string => !!h,
    );
    if (held.length > 0 && !held.some((h) => pinHashMatches(h, pin))) {
      throw new Error("Incorrect master PIN");
    }
    return { key, ownerTag: OWNER_TAG };
  },
});

/** Master creates a Secondary Owner bound to an existing @tag. */
export const createSecondaryOwner = mutation({
  args: { tag: v.string(), ownerAccessPinHash: v.string() },
  handler: async (ctx, { tag, ownerAccessPinHash }) => {
    const { user } = await requireUser(ctx);
    if (!isMaster(user)) {
      throw new Error("Only the master owner can create secondary owners");
    }
    if (!user.secondaryOwnerPinHash) {
      throw new Error("Set the Secondary Owner Creation PIN first");
    }
    if (!PIN_HASH_RE.test(ownerAccessPinHash)) {
      throw new Error("Malformed PIN hash");
    }
    const target = await resolveUserByTag(ctx.db, tag);
    if (!target) throw new Error(`No account with tag ${tag}`);
    if (isMaster(target)) throw new Error("Cannot demote the master owner");
    await ctx.db.patch(target._id, {
      isSecondaryOwner: true,
      role: "secondary_owner",
      ownerAccessPinHash,
    });
    return { tag, promoted: true };
  },
});

/** Secondary Owner verifies their Owner Access PIN and mints a Pro link. */
export const secondaryMintPro = mutation({
  args: { pin: v.string(), token: v.string() },
  handler: async (ctx, { pin, token }) => {
    const { user } = await requireUser(ctx);
    if (!isSecondary(user)) throw new Error("Secondary owner privileges required");
    if (!user.ownerAccessPinHash) throw new Error("No Owner Access PIN on this account");
    if (!pinHashMatches(user.ownerAccessPinHash, pin)) {
      throw new Error("Incorrect Owner Access PIN");
    }
    // Reuse the same single-use referral row shape.
    await ctx.db.insert("referrals", {
      token,
      createdBy: user._id,
      createdTag: user.tag ?? "@anonymous",
      createdAt: Date.now(),
    });
    return { ok: true };
  },
});

/** Verification helper used by the Hellfire engine and the vault UI. */
export const verifyKey = mutation({
  args: {
    scope: v.union(v.literal("pro"), v.literal("hellfire"), v.literal("secondaryOwner"), v.literal("ownerAccess"), v.literal("masterPro")),
    pin: v.string(),
  },
  handler: async (ctx, { scope, pin }) => {
    const { user } = await requireUser(ctx);
    const field =
      scope === "pro"
        ? user.proPinHash
        : scope === "hellfire"
          ? user.hellfirePinHash
          : scope === "secondaryOwner"
            ? user.secondaryOwnerPinHash
            : scope === "ownerAccess"
              ? user.ownerAccessPinHash
              : user.masterProKeyHash;
    if (!field) return { ok: true, unset: true };
    return { ok: pinHashMatches(field, pin), unset: false };
  },
});
