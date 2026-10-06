import { v } from "convex/values";
import { Doc } from "./_generated/dataModel";
import { mutation, query } from "./_generated/server";
import {
  NOT_QUARANTINED,
  isQuarantined,
  requireUser,
  resolveUserByTag,
} from "./util";

// Digits are allowed so handles like @Zarif_sarker11 work (guest tags below
// stay letters-only).
const TAG_RE = /^@[a-zA-Z0-9_]+$/;
const BIO_MAX = 280;

/** Letters only, to satisfy TAG_RE — guests get `@guest_<6 letters>`. */
const GUEST_LETTERS = "abcdefghijklmnopqrstuvwxyz";

/**
 * Grant the current (typically anonymous) session a real `@guest_*` handle.
 *
 * "Continue as @guest" signs the visitor in anonymously, but every session
 * still needs a unique @tag before the Archive shell opens. This allocates one
 * on the spot so guests land straight on the dashboard with full read/upload
 * permissions instead of being stopped at the onboarding gate. Idempotent: a
 * session that already has a tag keeps it.
 */
export const claimGuestTag = mutation({
  args: {},
  handler: async (ctx) => {
    const { userId, user } = await requireUser(ctx);
    if (user.tag) return { tag: user.tag, created: false };

    for (let attempt = 0; attempt < 8; attempt++) {
      const suffix = Array.from(crypto.getRandomValues(new Uint8Array(6)))
        .map((b) => GUEST_LETTERS[b % GUEST_LETTERS.length])
        .join("");
      const candidate = `@guest_${suffix}`;
      const taken = await resolveUserByTag(ctx.db, candidate);
      if (!taken) {
        await ctx.db.patch(userId, { tag: candidate });
        return { tag: candidate, created: true };
      }
    }

    throw new Error("Could not allocate a guest tag — please try again");
  },
});

export const updateProfile = mutation({
  args: { tag: v.optional(v.string()), bio: v.optional(v.string()) },
  handler: async (ctx, { tag, bio }) => {
    const { userId, user } = await requireUser(ctx);

    if (tag !== undefined && tag !== user.tag) {
      if (!TAG_RE.test(tag)) {
        throw new Error(
          "Tags start with @ and use letters or underscores only (no spaces or digits)",
        );
      }
      const existing = await resolveUserByTag(ctx.db, tag);
      if (existing && existing._id !== userId) {
        throw new Error("That tag is already taken");
      }
    }

    const patch: { tag?: string; bio?: string } = {};
    if (tag !== undefined) patch.tag = tag;
    if (bio !== undefined) {
      patch.bio = bio.trim().slice(0, BIO_MAX);
    }
    if (Object.keys(patch).length > 0) {
      await ctx.db.patch(userId, patch);
    }
    return await ctx.db.get(userId) as Doc<"users">;
  },
});

export const getByTag = query({
  args: { tag: v.string() },
  handler: async (ctx, { tag }) => {
    // Quarantined accounts are unreachable by tag (resolveUserByTag filters them).
    const found = await resolveUserByTag(ctx.db, tag);
    return isQuarantined(found) ? null : found;
  },
});

export const getMe = query({
  args: {},
  handler: async (ctx) => {
    const { user } = await requireUser(ctx);
    return user;
  },
});

// Directory for starting DMs. Excludes users involved in a block with the caller.
export const listDirectory = query({
  args: {},
  handler: async (ctx) => {
    const { userId } = await requireUser(ctx);
    const users = await ctx.db
      .query("users")
      .filter((q) => q.neq(q.field("tag"), undefined))
      .filter(NOT_QUARANTINED)
      .take(200);

    const [blockedByMe, blockingMe] = await Promise.all([
      ctx.db
        .query("blocks")
        .withIndex("by_blocker", (q) => q.eq("blockerId", userId))
        .collect(),
      ctx.db
        .query("blocks")
        .withIndex("by_blocked", (q) => q.eq("blockedId", userId))
        .collect(),
    ]);
    const excluded = new Set([
      ...blockedByMe.map((b) => b.blockedId),
      ...blockingMe.map((b) => b.blockerId),
    ]);

    return users
      .filter((u) => u._id !== userId && !excluded.has(u._id))
      .map((u) => ({
        _id: u._id,
        tag: u.tag!,
        name: u.name,
        image: u.image,
      }));
  },
});
