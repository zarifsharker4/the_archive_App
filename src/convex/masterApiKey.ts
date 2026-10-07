import { getAuthUserId } from "@convex-dev/auth/server";
import { v } from "convex/values";
import { mutation, query } from "./_generated/server";

const MASTER_TAG = "@Zarif_Sarker";

async function requireMasterOwner(ctx: any) {
  const userId = await getAuthUserId(ctx);
  if (!userId) {
    throw new Error("You must be signed in to manage API keys.");
  }
  const user = await ctx.db.get(userId);
  if (!user || user.tag !== MASTER_TAG) {
    throw new Error("Only the Master Owner (@Zarif_Sarker) can manage the system-wide API key.");
  }
  return userId;
}

/** Set the system-wide OpenRouter API key (Master Owner only). */
export const setOpenRouterKey = mutation({
  args: {
    key: v.string(),
  },
  handler: async (ctx, args) => {
    const userId = await requireMasterOwner(ctx);
    await ctx.db.patch(userId, {
      openrouterApiKey: args.key.trim(),
    });
    return { success: true };
  },
});

/** Remove the system-wide OpenRouter API key (Master Owner only). */
export const removeOpenRouterKey = mutation({
  args: {},
  handler: async (ctx) => {
    const userId = await requireMasterOwner(ctx);
    await ctx.db.patch(userId, {
      openrouterApiKey: undefined,
    });
    return { success: true };
  },
});

/** Get the system-wide OpenRouter API key (Master Owner only). */
export const getOpenRouterKey = query({
  args: {},
  handler: async (ctx) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) return null;
    const user = await ctx.db.get(userId);
    if (!user || user.tag !== MASTER_TAG) return null;
    return user.openrouterApiKey ?? null;
  },
});

/** Get the system-wide OpenRouter API key for chatbot usage.
 *  This is readable by all authenticated users so chatbots can route through
 *  the Master Owner's key. Returns null if no key is configured. */
export const getSystemOpenRouterKey = query({
  args: {},
  handler: async (ctx) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) return null;
    // Find the master owner's record
    const user = await ctx.db
      .query("users")
      .withIndex("by_tag", (q) => q.eq("tag", MASTER_TAG))
      .first();
    return user?.openrouterApiKey ?? null;
  },
});
