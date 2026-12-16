import { getAuthUserId } from "@convex-dev/auth/server";
import { v } from "convex/values";
import { mutation, query, type MutationCtx, type QueryCtx } from "./_generated/server";
import type { Id } from "./_generated/dataModel";

/**
 * Z guide — tiny per-account state.
 *
 * `zGuideSeen` holds one row per (userId, guideId) that the account has
 * dismissed, so a tip shows exactly once per account on every device.
 * `users.zGuideEnabled` holds the on/off switch; absent means on.
 *
 * No model, no network call: this file only stores flags.
 */

async function currentUserId(ctx: QueryCtx | MutationCtx): Promise<Id<"users"> | null> {
  try {
    return await getAuthUserId(ctx);
  } catch {
    return null;
  }
}

function cleanGuideId(raw: string): string {
  const id = raw.trim().toLowerCase();
  if (!id || id.length > 64) throw new Error("Unknown guide id.");
  return id;
}

/** The account's switch and the ids it has already seen. */
export const state = query({
  args: {},
  handler: async (ctx): Promise<{ enabled: boolean; seen: string[] } | null> => {
    const userId = await currentUserId(ctx);
    if (!userId) return null;

    const [user, rows] = await Promise.all([
      ctx.db.get(userId),
      ctx.db
        .query("zGuideSeen")
        .withIndex("by_user_guide", (q) => q.eq("userId", userId))
        .collect(),
    ]);

    return {
      enabled: user?.zGuideEnabled !== false,
      seen: rows.map((row) => row.guideId),
    };
  },
});

/** Mark one tip as seen. Writing the same id twice keeps a single row. */
export const markSeen = mutation({
  args: { guideId: v.string() },
  handler: async (ctx, { guideId }): Promise<boolean> => {
    const userId = await currentUserId(ctx);
    if (!userId) return false;

    const id = cleanGuideId(guideId);
    const existing = await ctx.db
      .query("zGuideSeen")
      .withIndex("by_user_guide", (q) => q.eq("userId", userId).eq("guideId", id))
      .unique();
    if (existing) return true;

    await ctx.db.insert("zGuideSeen", { userId, guideId: id, seenAt: Date.now() });
    return true;
  },
});

/** The Settings switch. Saved on the account so it follows every device. */
export const setEnabled = mutation({
  args: { enabled: v.boolean() },
  handler: async (ctx, { enabled }): Promise<boolean> => {
    const userId = await currentUserId(ctx);
    if (!userId) throw new Error("Sign in to change the Z guide.");

    await ctx.db.patch(userId, { zGuideEnabled: enabled });
    return enabled;
  },
});

/** Clear every seen tip for this account, so tips show again. */
export const resetSeen = mutation({
  args: {},
  handler: async (ctx): Promise<number> => {
    const userId = await currentUserId(ctx);
    if (!userId) return 0;

    const rows = await ctx.db
      .query("zGuideSeen")
      .withIndex("by_user_guide", (q) => q.eq("userId", userId))
      .collect();
    for (const row of rows) await ctx.db.delete(row._id);
    return rows.length;
  },
});
