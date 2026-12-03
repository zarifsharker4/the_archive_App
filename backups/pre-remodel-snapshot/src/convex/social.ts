import { v } from "convex/values";
import { Id } from "./_generated/dataModel";
import { mutation, query } from "./_generated/server";
import { isQuarantined, requireUser, resolveUserByTag } from "./util";

export const getSocialState = query({
  args: { tag: v.string() },
  handler: async (ctx, { tag }) => {
    const { userId, user } = await requireUser(ctx);
    const target = await resolveUserByTag(ctx.db, tag);

    // Quarantined accounts have no public presence: no profile, no follower
    // counts, and nothing to follow/block/restrict.
    if (!target || isQuarantined(target)) {
      return null;
    }

    const [
      followers,
      following,
      drops,
      iFollow,
      iBlock,
      blocksMe,
      iRestrict,
    ] = await Promise.all([
      ctx.db
        .query("follows")
        .withIndex("by_following", (q) => q.eq("followingId", target._id))
        .collect(),
      ctx.db
        .query("follows")
        .withIndex("by_follower", (q) => q.eq("followerId", target._id))
        .collect(),
      ctx.db
        .query("posts")
        .withIndex("by_tag", (q) => q.eq("ownerTag", tag))
        .filter((q) => q.eq(q.field("reserved"), false))
        .collect(),
      ctx.db
        .query("follows")
        .withIndex("by_follower", (q) => q.eq("followerId", userId))
        .filter((q) => q.eq(q.field("followingId"), target._id))
        .first(),
      ctx.db
        .query("blocks")
        .withIndex("by_blocker", (q) => q.eq("blockerId", userId))
        .filter((q) => q.eq(q.field("blockedId"), target._id))
        .first(),
      ctx.db
        .query("blocks")
        .withIndex("by_blocker", (q) => q.eq("blockerId", target._id))
        .filter((q) => q.eq(q.field("blockedId"), userId))
        .first(),
      ctx.db
        .query("restrictions")
        .withIndex("by_restricter", (q) => q.eq("restricterId", userId))
        .filter((q) => q.eq(q.field("restrictedId"), target._id))
        .first(),
    ]);

    return {
      exists: true as const,
      isSelf: target._id === userId,
      followers: followers.length,
      following: following.length,
      drops: drops.length,
      isFollowing: !!iFollow,
      blockedByMe: !!iBlock,
      blockedMe: !!blocksMe,
      restrictedByMe: !!iRestrict,
      otherId: target._id as Id<"users">,
      me: user.tag ?? null,
    };
  },
});

export const toggleFollow = mutation({
  args: { tag: v.string() },
  handler: async (ctx, { tag }) => {
    const { userId, user } = await requireUser(ctx);
    const target = await resolveUserByTag(ctx.db, tag);
    if (!target || !target.tag) throw new Error("User not found");
    if (target._id === userId) throw new Error("You can't follow yourself");

    const existing = await ctx.db
      .query("follows")
      .withIndex("by_follower", (q) => q.eq("followerId", userId))
      .filter((q) => q.eq(q.field("followingId"), target._id))
      .first();

    if (existing) {
      await ctx.db.delete(existing._id);
      return { following: false };
    }

    await ctx.db.insert("follows", {
      followerId: userId,
      followerTag: user.tag ?? "@anonymous",
      followingId: target._id,
      followingTag: target.tag,
      createdAt: Date.now(),
    });
    return { following: true };
  },
});

export const toggleBlock = mutation({
  args: { tag: v.string() },
  handler: async (ctx, { tag }) => {
    const { userId, user } = await requireUser(ctx);
    const target = await resolveUserByTag(ctx.db, tag);
    if (!target || !target.tag) throw new Error("User not found");
    if (target._id === userId) throw new Error("You can't block yourself");

    const existing = await ctx.db
      .query("blocks")
      .withIndex("by_blocker", (q) => q.eq("blockerId", userId))
      .filter((q) => q.eq(q.field("blockedId"), target._id))
      .first();

    if (existing) {
      await ctx.db.delete(existing._id);
      return { blocked: false };
    }

    // Blocking severs the social graph in both directions.
    const followsToRemove = [
      ...(await ctx.db
        .query("follows")
        .withIndex("by_follower", (q) => q.eq("followerId", userId))
        .filter((q) => q.eq(q.field("followingId"), target._id))
        .collect()),
      ...(await ctx.db
        .query("follows")
        .withIndex("by_follower", (q) => q.eq("followerId", target._id))
        .filter((q) => q.eq(q.field("followingId"), userId))
        .collect()),
    ];
    for (const f of followsToRemove) await ctx.db.delete(f._id);

    await ctx.db.insert("blocks", {
      blockerId: userId,
      blockerTag: user.tag ?? "@anonymous",
      blockedId: target._id,
      blockedTag: target.tag,
      createdAt: Date.now(),
    });
    return { blocked: true };
  },
});

export const toggleRestrict = mutation({
  args: { tag: v.string() },
  handler: async (ctx, { tag }) => {
    const { userId, user } = await requireUser(ctx);
    const target = await resolveUserByTag(ctx.db, tag);
    if (!target || !target.tag) throw new Error("User not found");
    if (target._id === userId) throw new Error("You can't restrict yourself");

    const existing = await ctx.db
      .query("restrictions")
      .withIndex("by_restricter", (q) => q.eq("restricterId", userId))
      .filter((q) => q.eq(q.field("restrictedId"), target._id))
      .first();

    if (existing) {
      await ctx.db.delete(existing._id);
      return { restricted: false };
    }

    await ctx.db.insert("restrictions", {
      restricterId: userId,
      restricterTag: user.tag ?? "@anonymous",
      restrictedId: target._id,
      restrictedTag: target.tag,
      createdAt: Date.now(),
    });
    return { restricted: true };
  },
});
