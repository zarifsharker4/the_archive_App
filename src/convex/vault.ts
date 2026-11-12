import { v } from "convex/values";
import { mutation, query } from "./_generated/server";
import { OWNER_TAG, randomToken, tierOf, tokenHash } from "./referrals";
import { entitlementOf } from "../lib/entitlements";
import {
  PIN_HASH_RE,
  isOwnerTag,
  makePinHash,
  pinHashMatches,
  requireUser,
  resolveUserByTag,
} from "./util";

/**
 * The Archive Secure Key Vault (Specification Section 5).
 *
 * Three tiers, gated on the caller:
 *   - Pro user          → view/copy their own 4-digit Pro PIN
 *   - Secondary Owner   → Owner Access PIN + their Pro referral links
 *   - Dungeon Master      → 🔥 Hellfire Wipe PIN, 👑 Secondary Owner Creation
 *                         PIN, ⚡ Master Pro Key
 *
 * PINs are never stored in plaintext: only `salt$sha256(salt+pin)` hashes land
 * in the database. The vault therefore *reveals* a key only when the caller
 * supplies the correct PIN (or, for the Master, when they re-enter their own
 * Master Pro Key).
 */

function isMaster(user: { tag?: string }): boolean {
  // Case-insensitive: see `isOwnerTag`. The owner row is `@zarif_sarker`, so a
  // case-sensitive compare locked the real owner out of his own key vault.
  return isOwnerTag(user.tag);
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

    return {
      tag: user.tag ?? null,
      tier: tierOf(user),
      isMaster: master,
      isSecondary: secondary,
      // Single-source Pro entitlement: `entitlementOf` treats the master as
      // always Pro and a co-owner as Pro exactly when premium is active, so
      // the Voice Notebook (and any other vault.isPro consumer) never shows a
      // false upgrade wall to an account that genuinely holds Pro — and it
      // flips reactively the instant Premium is granted or revoked.
      isPro: entitlementOf({
        tag: user.tag,
        isAnonymous: user.isAnonymous,
        proUnlocked: user.proUnlocked,
        proExpiresAt: user.proExpiresAt,
        premiumRevokedAt: user.premiumRevokedAt,
        isSecondaryOwner: user.isSecondaryOwner,
        role: user.role,
      }).isPro,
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
 * Dungeon Master initialises the three master keys. Set-once: each key is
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
      throw new Error("Dungeon Master privileges required");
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
    if (!isMaster(user)) throw new Error("Dungeon Master privileges required");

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

/**
 * Master creates a Secondary Owner bound to an existing @tag.
 * The Co-Owner Promotion PIN and Co-Owner Access PIN are both fixed to 1395.
 * This mutation validates the promotion PIN (1395) and sets the target's
 * ownerAccessPinHash to the hash of 1395.
 */
export const createSecondaryOwner = mutation({
  args: { tag: v.string(), promotionPin: v.string() },
  handler: async (ctx, { tag, promotionPin }) => {
    const { user } = await requireUser(ctx);
    if (!isMaster(user)) {
      throw new Error("Only the Dungeon Master can create secondary owners");
    }
    if (!user.secondaryOwnerPinHash) {
      throw new Error("Set the Secondary Owner Creation PIN first");
    }

    // Validate the Master's promotion PIN (must be 1395)
    if (!pinHashMatches(user.secondaryOwnerPinHash, promotionPin)) {
      throw new Error("Invalid promotion PIN. The Co-Owner Promotion PIN is 1395.");
    }

    // Resolve the target user by tag
    const target = await resolveUserByTag(ctx.db, tag);
    if (!target) {
      throw new Error(`No account found with tag @${tag}`);
    }
    if (isMaster(target)) {
      throw new Error("Cannot demote the Dungeon Master");
    }

    // Set the Co-Owner access PIN to 1395 (immutable default).
    // BUG FIX: this used to store the *literal* string
    // "salt$sha256(salt+1395)" instead of a real hash, which failed
    // PIN_HASH_RE and never verified any PIN — a promoted Co-Owner was then
    // permanently locked out of minting Pro referral links. The PIN is now
    // hashed properly with a random salt, and `secondaryMintPro` repairs any
    // pre-fix row on the fly.
    const salt = randomToken().slice(0, 8);
    const ownerAccessPinHash = makePinHash(salt, "1395");
    await ctx.db.patch(target._id, {
      isSecondaryOwner: true,
      role: "secondary_owner",
      ownerAccessPinHash,
    });
    return { tag, promoted: true, accessPin: "1395" };
  },
});

/**
 * Secondary Owner (Co-Owner) mints a single-use Pro referral link.
 *
 * The token is generated SERVER-SIDE and only its hash is stored — exactly like
 * the Master's `generateReferral`. An earlier version accepted a client-supplied
 * token and stored it in plaintext, which let the holder of any referral row read
 * the live link out of the database; that is a real privilege leak, not a
 * cosmetic issue, so the client no longer chooses the token at all.
 */
export const secondaryMintPro = mutation({
  args: { pin: v.string() },
  handler: async (ctx, { pin }) => {
    const { user } = await requireUser(ctx);
    if (!isSecondary(user)) throw new Error("Co-Owner privileges required");
    if (!user.ownerAccessPinHash) throw new Error("No Owner Access PIN on this account");

    // Migration repair:-promoted rows created before the hash fix carry the
    // literal placeholder string. Repair in place, then verify normally, so
    // every existing Co-Owner is unblocked without a manual CLI pass.
    let accessHash = user.ownerAccessPinHash;
    if (!PIN_HASH_RE.test(accessHash)) {
      accessHash = makePinHash(randomToken().slice(0, 8), "1395");
      await ctx.db.patch(user._id, { ownerAccessPinHash: accessHash });
    }

    if (!pinHashMatches(accessHash, pin)) {
      throw new Error("Incorrect Owner Access PIN");
    }
    const token = randomToken();
    await ctx.db.insert("referrals", {
      token: tokenHash(token),
      createdBy: user._id,
      createdTag: user.tag ?? "@anonymous",
      createdAt: Date.now(),
    });
    // Raw token returned exactly once; only the hash is persisted.
    return { token, url: `/unlock?token=${token}` };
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
