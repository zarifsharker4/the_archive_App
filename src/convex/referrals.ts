import { sha256 } from "@oslojs/crypto/sha2";
import { v } from "convex/values";
import { Doc } from "./_generated/dataModel";
import { mutation, query } from "./_generated/server";
import { pinHashMatches, requireUser } from "./util";

/** The one and only master owner tag — full admin rights live here. */
export const OWNER_TAG = "@Zarif_Sarker";

export function isOwner(user: Doc<"users">): boolean {
  return user.tag === OWNER_TAG;
}

export function randomToken(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(24));
  const hex = Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
  return hex;
}

export function tokenHash(token: string): string {
  const bytes = new TextEncoder().encode("archive-referral:" + token);
  return Array.from(sha256(bytes))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

/**
 * The four account tiers, in ascending order of authority.
 *
 * Co-Owner is the Secondary Owner role: promoted by the Master with the
 * Secondary Owner Creation PIN, entitled to mint Pro referral links and to
 * quarantine (wipe) other accounts — but never to restore them, which is
 * Master-only.
 */
export type AccountTier = "free" | "pro" | "co-owner" | "master";

export function tierOf(user: {
  tag?: string;
  isSecondaryOwner?: boolean;
  role?: string;
  proUnlocked?: boolean;
}): AccountTier {
  // Compared against the tag directly — `isOwner` takes a full Doc<"users"> and
  // this helper is called with loose shapes from several modules.
  if (user.tag === OWNER_TAG) return "master";
  if (user.isSecondaryOwner || user.role === "secondary_owner") return "co-owner";
  if (user.proUnlocked) return "pro";
  return "free";
}

export function isSecondary(user: {
  tag?: string;
  isSecondaryOwner?: boolean;
  role?: string;
}): boolean {
  const t = tierOf(user);
  return t === "master" || t === "co-owner";
}

/** Who am I? Includes tier + owner flags for UI gating and badges. */
export const me = query({
  args: {},
  handler: async (ctx) => {
    const { user } = await requireUser(ctx);
    return {
      ownerId: user._id,
      tag: user.tag ?? null,
      isOwner: isOwner(user),
      tier: tierOf(user),
      isSecondaryOwner: tierOf(user) === "co-owner",
      hasProPin: !!user.proPinHash,
      proUnlocked: !!user.proUnlocked,
    };
  },
});

/**
 * The master owner tag carries full admin rights. Promoted the first time the
 * owner opens Settings, and re-asserted on every visit (idempotent).
 */
export const ensureOwnerRole = mutation({
  args: {},
  handler: async (ctx) => {
    const { userId, user } = await requireUser(ctx);
    if (!isOwner(user)) return false;
    if (user.role !== "admin") {
      await ctx.db.patch(userId, { role: "admin" });
    }
    return true;
  },
});

/** Owner-only: generate the next single-use referral token. */
export const generateReferral = mutation({
  args: {},
  handler: async (ctx) => {
    const { userId, user } = await requireUser(ctx);
    if (!isOwner(user)) {
      throw new Error("Only the master owner (@Zarif_Sarker) can generate referral tokens");
    }
    const token = randomToken();
    await ctx.db.insert("referrals", {
      token: tokenHash(token),
      createdBy: userId,
      createdTag: user.tag ?? OWNER_TAG,
      createdAt: Date.now(),
    });
    // Return the RAW token exactly once — only its hash is stored.
    return { token, url: `/unlock?token=${token}` };
  },
});

/** Owner-only: recent tokens with redemption status. */
export const listReferrals = query({
  args: {},
  handler: async (ctx) => {
    const { user } = await requireUser(ctx);
    if (!isOwner(user)) return [];
    const rows = await ctx.db
      .query("referrals")
      .withIndex("by_creator", (q) => q.eq("createdBy", user._id))
      .order("desc")
      .take(30);
    return rows.map((r) => ({
      _id: r._id,
      redeemed: !!r.redeemedAt,
      redeemedTag: r.redeemedTag ?? null,
      createdAt: r.createdAt,
      redeemedAt: r.redeemedAt ?? null,
    }));
  },
});

/**
 * Redeem a referral token. Single use: the moment it succeeds, the token is
 * permanently burned. Returns whether the caller still needs to set a PIN.
 */
export const redeemReferral = mutation({
  args: { token: v.string() },
  handler: async (ctx, { token }) => {
    const { userId, user } = await requireUser(ctx);
    if (user.proPinHash) {
      throw new Error("This account is already Pro");
    }
    const clean = token.trim();
    if (!/^[0-9a-f]{48}$/.test(clean)) {
      throw new Error("Invalid referral token format");
    }
    const row = await ctx.db
      .query("referrals")
      .withIndex("by_token", (q) => q.eq("token", tokenHash(clean)))
      .first();
    if (!row) throw new Error("Unknown referral token");
    if (row.redeemedAt || row.redeemedBy) {
      throw new Error("This referral link has already been used and is now dead");
    }
    await ctx.db.patch(row._id, {
      redeemedBy: userId,
      redeemedTag: user.tag,
      redeemedAt: Date.now(),
    });
    await ctx.db.patch(user._id, { proUnlocked: true });
    return { needsPinSetup: true };
  },
});

/** Verify the 4-digit Pro PIN to open the Upside Down overlay. */
export const verifyProPin = mutation({
  args: { pin: v.string() },
  handler: async (ctx, { pin }) => {
    const { user } = await requireUser(ctx);
    if (!user.proPinHash) return { ok: true, needsPinSetup: true };
    return { ok: pinHashMatches(user.proPinHash, pin), needsPinSetup: false };
  },
});

/** First Pro entry: set the 4-digit PIN (only allowed once, without a PIN). */
export const setProPin = mutation({
  args: { pinHash: v.string() },
  handler: async (ctx, { pinHash }) => {
    const { user } = await requireUser(ctx);
    if (user.proPinHash) {
      throw new Error("Pro PIN already set");
    }
    if (!/^[0-9a-f]{8}\$[0-9a-f]{64}$/.test(pinHash)) {
      throw new Error("Malformed PIN hash");
    }
    await ctx.db.patch(user._id, { proPinHash: pinHash });
  },
});
