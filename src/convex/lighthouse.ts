import { v } from "convex/values";
import { mutation, query } from "./_generated/server";
import { requireUser } from "./util";

/**
 * Lighthouse Beacon — owner broadcast log.
 *
 * Owner-only: `sendBroadcast` appends a scrolling neon alert to the shared
 * beacon; `listBroadcasts` returns every past broadcast in newest-first order
 * so any signed-in session can display the top one on load. `clearBroadcasts`
 * erases the log.
 */

export const sendBroadcast = mutation({
  args: {
    message: v.string(),
    ownerTag: v.string(),
  },
  handler: async (ctx, { message, ownerTag }) => {
    const { userId, user } = await requireUser(ctx);
    if (user.tag !== ownerTag) {
      throw new Error("Only the broadcast owner may send alerts.");
    }
    await ctx.db.insert("lighthouse", {
      message,
      ownerId: userId,
      ownerTag,
      createdAt: Date.now(),
    });
  },
});

export const listBroadcasts = query({
  args: {},
  handler: async (ctx) => {
    const { user } = await requireUser(ctx);
    const rows = await ctx.db
      .query("lighthouse")
      .withIndex("by_owner", (q) => q.eq("ownerId", user._id))
      .order("desc")
      .take(50);
    return rows.map((r) => ({
      _id: r._id,
      message: r.message,
      ownerTag: r.ownerTag,
      createdAt: r.createdAt,
    }));
  },
});

export const clearBroadcasts = mutation({
  args: {},
  handler: async (ctx) => {
    const { userId, user } = await requireUser(ctx);
    const rows = await ctx.db
      .query("lighthouse")
      .withIndex("by_owner", (q) => q.eq("ownerId", userId))
      .collect();
    for (const r of rows) {
      await ctx.db.delete(r._id);
    }
  },
});
