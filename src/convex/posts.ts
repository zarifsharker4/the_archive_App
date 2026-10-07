import { v } from "convex/values";
import { makeFunctionReference } from "convex/server";
import { Doc } from "./_generated/dataModel";
import { mutation, query } from "./_generated/server";
import {
  MAX_PAYLOAD_B64,
  MAX_THUMB_B64,
} from "./posts.constants";
import { isOwner } from "./referrals";
import {
  PIN_HASH_RE,
  pinHashMatches,
  requireUser,
  resolveUserByTag,
} from "./util";

export type FeedPost = Doc<"posts"> & { mine: boolean };

/**
 * The Web Push fan-out action lives in `pushNode.ts`, which carries the
 * `"use node"` directive (web-push needs Node's crypto + http stack). Node
 * modules are excluded from the generated `api.d.ts`, so it is referenced by
 * name rather than through `internal.*`.
 */
const NOTIFY_FOLLOWERS = makeFunctionReference<"action", {
  ownerTag: string;
  fileName: string;
  postId: string;
}>("pushNode.js:notifyFollowersOfDrop");

export const createDrop = mutation({
  args: {
    fileName: v.string(),
    mime: v.string(),
    caption: v.optional(v.string()),
    originalSize: v.number(),
    compressedSize: v.number(),
    thumb: v.optional(v.string()),
    payload: v.optional(v.string()),
    pinHash: v.optional(v.string()),
    reserved: v.boolean(),
    onDeviceOnly: v.boolean(),
  },
  handler: async (ctx, args) => {
    const { userId, user } = await requireUser(ctx);
    if (!user.tag) throw new Error("Claim your @tag first");

    if (args.payload && args.payload.length > MAX_PAYLOAD_B64) {
      throw new Error("Payload exceeds relay cap");
    }
    if (args.thumb && args.thumb.length > MAX_THUMB_B64) {
      throw new Error("Thumbnail too large");
    }
    if (args.pinHash && !PIN_HASH_RE.test(args.pinHash)) {
      throw new Error("Invalid PIN hash");
    }

    const postId = await ctx.db.insert("posts", {
      ownerId: userId,
      ownerTag: user.tag,
      fileName: args.fileName,
      mime: args.mime,
      caption: args.caption,
      originalSize: args.originalSize,
      compressedSize: args.compressedSize,
      thumb: args.thumb,
      payload: args.payload,
      pinHash: args.pinHash,
      reserved: args.reserved,
      onDeviceOnly: args.onDeviceOnly,
      createdAt: Date.now(),
    });

    // Section 6: push a notification to every follower of this account. Only
    // public drops are announced — reserved/PIN-locked vault items stay silent.
    if (!args.reserved) {
      try {
        await ctx.scheduler.runAfter(0, NOTIFY_FOLLOWERS, {
          ownerTag: user.tag!,
          fileName: args.fileName,
          postId,
        });
      } catch {
        // Push is best-effort; a scheduler failure must not fail the drop.
      }
    }

    return postId;
  },
});

/** Single drop for the push-notification deep link (/dashboard/drop/:id). */
export const getById = query({
  args: { id: v.id("posts") },
  handler: async (ctx, { id }) => {
    const { userId } = await requireUser(ctx);
    const post = await ctx.db.get(id);
    if (!post) return null;

    // Respect the same block matrix the feed uses.
    const owner = await ctx.db.get(post.ownerId);
    if (!owner) return null;
    const blocks = await Promise.all([
      ctx.db
        .query("blocks")
        .withIndex("by_blocker", (q) => q.eq("blockerId", userId))
        .filter((q) => q.eq(q.field("blockedId"), post.ownerId))
        .first(),
      ctx.db
        .query("blocks")
        .withIndex("by_blocker", (q) => q.eq("blockerId", post.ownerId))
        .filter((q) => q.eq(q.field("blockedId"), userId))
        .first(),
    ]);
    if (blocks[0] || blocks[1]) return null;
    // A reserved drop is only reachable by its owner.
    if (post.reserved && post.ownerId !== userId) return null;

    return { ...post, mine: post.ownerId === userId };
  },
});

export const listFeed = query({
  args: {},
  handler: async (ctx) => {
    const { userId, user } = await requireUser(ctx);
    if (!user.tag) return [];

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
    const excluded = new Set<string>([
      ...blockedByMe.map((b) => b.blockedTag),
      ...blockingMe.map((b) => b.blockerTag),
    ]);

    const rows = await ctx.db
      .query("posts")
      .withIndex("by_created", (q) => q.gt("createdAt", 0))
      .order("desc")
      .take(150);

    return rows
      .filter((p) => !p.reserved && !excluded.has(p.ownerTag))
      .slice(0, 60)
      .map((p) => ({ ...p, mine: p.ownerId === userId }));
  },
});

export const listByTag = query({
  args: { tag: v.string() },
  handler: async (ctx, { tag }) => {
    const { userId } = await requireUser(ctx);
    const target = await resolveUserByTag(ctx.db, tag);
    if (!target) return [];

    const [iBlocked, blockedMe] = await Promise.all([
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
    ]);
    if (iBlocked || blockedMe) return [];

    const rows = await ctx.db
      .query("posts")
      .withIndex("by_tag", (q) => q.eq("ownerTag", tag))
      .filter((q) => q.eq(q.field("reserved"), false))
      .collect();

    return rows
      .sort((a, b) => b.createdAt - a.createdAt)
      .map((p) => ({ ...p, mine: p.ownerId === userId }));
  },
});

// Everything owned by the current user, including reserved drops (Reserve view).
export const listMyDrops = query({
  args: {},
  handler: async (ctx) => {
    const { userId } = await requireUser(ctx);
    const rows = await ctx.db
      .query("posts")
      .withIndex("by_owner", (q) => q.eq("ownerId", userId))
      .order("desc")
      .collect();
    return rows.map((p) => ({ ...p, mine: true }));
  },
});

export const verifyPin = mutation({
  args: { postId: v.id("posts"), pin: v.string() },
  handler: async (ctx, { postId, pin }) => {
    await requireUser(ctx);
    const post = await ctx.db.get(postId);
    if (!post) throw new Error("Drop not found");
    if (!post.pinHash) return true;
    return pinHashMatches(post.pinHash, pin);
  },
});

export const verifyMessagePin = mutation({
  args: { messageId: v.id("messages"), pin: v.string() },
  handler: async (ctx, { messageId, pin }) => {
    await requireUser(ctx);
    const message = await ctx.db.get(messageId);
    if (!message) throw new Error("Message not found");
    const pinHash = message.attachment?.pinHash;
    if (!pinHash) return true;
    return pinHashMatches(pinHash, pin);
  },
});

export const deleteDrop = mutation({
  args: { postId: v.id("posts") },
  handler: async (ctx, { postId }) => {
    const { userId } = await requireUser(ctx);
    const post = await ctx.db.get(postId);
    if (!post) return;
    if (post.ownerId !== userId) throw new Error("Not your drop");
    await ctx.db.delete(postId);
  },
});

export const setReserved = mutation({
  args: { postId: v.id("posts"), reserved: v.boolean() },
  handler: async (ctx, { postId, reserved }) => {
    const { userId } = await requireUser(ctx);
    const post = await ctx.db.get(postId);
    if (!post) throw new Error("Drop not found");
    if (post.ownerId !== userId) throw new Error("Not your drop");
    await ctx.db.patch(postId, { reserved });
  },
});

// ── Master Owner feed governance ──────────────────────────────────────────
// The Master can govern ANY drop in The Feed: delete it, lock or unlock it
// with a 4-digit PIN, or re-assign its privacy (public grid ↔ private
// reserve). `isOwner` is re-checked server-side in every entry point, so the
// client can never grant itself these rights.

/** Master-only: delete any drop, whoever dropped it. */
export const ownerDeleteDrop = mutation({
  args: { postId: v.id("posts") },
  handler: async (ctx, { postId }) => {
    const { user } = await requireUser(ctx);
    if (!isOwner(user)) throw new Error("Master owner privileges required");
    const post = await ctx.db.get(postId);
    if (!post) return { deleted: false, ownerTag: null as string | null };
    await ctx.db.delete(postId);
    return { deleted: true, ownerTag: post.ownerTag };
  },
});

/** Master-only: lock any drop behind a new 4-digit PIN, or clear its PIN. */
export const ownerSetDropPin = mutation({
  args: { postId: v.id("posts"), pinHash: v.optional(v.string()) },
  handler: async (ctx, { postId, pinHash }) => {
    const { user } = await requireUser(ctx);
    if (!isOwner(user)) throw new Error("Master owner privileges required");
    const post = await ctx.db.get(postId);
    if (!post) throw new Error("Drop not found");
    if (pinHash !== undefined && !PIN_HASH_RE.test(pinHash)) {
      throw new Error("Malformed PIN hash");
    }
    await ctx.db.patch(postId, { pinHash });
    return { locked: !!pinHash };
  },
});

/** Master-only: re-assign privacy (private reserve ↔ public feed). */
export const ownerSetDropPrivacy = mutation({
  args: { postId: v.id("posts"), reserved: v.boolean() },
  handler: async (ctx, { postId, reserved }) => {
    const { user } = await requireUser(ctx);
    if (!isOwner(user)) throw new Error("Master owner privileges required");
    const post = await ctx.db.get(postId);
    if (!post) throw new Error("Drop not found");
    await ctx.db.patch(postId, { reserved });
    return { reserved };
  },
});
