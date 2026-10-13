import { getAuthUserId } from "@convex-dev/auth/server";
import { v } from "convex/values";
import { internalQuery, mutation, query, type MutationCtx } from "./_generated/server";
import { findOwnerUser, isOwnerTag } from "./util";

/**
 * The Master Owner's tag.
 *
 * Compared **case-insensitively** everywhere in this file. The tag is unique in
 * the database (`users.findByTag` lowercases before its duplicate check), but
 * the row that actually carries `role: "master_owner"` is stored as
 * `@zarif_sarker`. A case-sensitive `!==` against `@Zarif_Sarker` therefore
 * denied the real owner access to his own key manager — and, more importantly
 * for this module, meant the guard could never authorize anyone at all.
 */
function isMaster(user: { tag?: string } | null): boolean {
  return isOwnerTag(user?.tag);
}

async function requireMasterOwner(ctx: MutationCtx) {
  const userId = await getAuthUserId(ctx);
  if (!userId) {
    throw new Error("You must be signed in to manage API keys.");
  }
  const user = await ctx.db.get(userId);
  if (!user || !isMaster(user)) {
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

/**
 * Read the system-wide OpenRouter key (Master Owner only).
 *
 * Formerly misnamed `getSystemOpenRouterKey`, which returned the Master's key
 * to *any* signed-in caller — including anonymous `@guest` sessions — so any
 * visitor could sign in as a guest and read the owner's paid credential
 * verbatim. It is now Master-scoped. The identical guard is applied inside the
 * `by_tag` lookup so a caller cannot read it by guessing a tag.
 */
export const getOpenRouterKey = query({
  args: {},
  handler: async (ctx) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) return null;
    const user = await ctx.db.get(userId);
    if (!user || !isMaster(user)) return null;
    return user.openrouterApiKey ?? null;
  },
});

/**
 * Server-side read of the system key for internal callers (`chat:send`).
 *
 * `internalQuery` functions are not callable from a client at all, which is
 * what makes them the right home for a value that must reach the model API but
 * never a browser.
 */
export const readSystemKey = internalQuery({
  args: {},
  handler: async (ctx): Promise<string | null> => {
    // Resolved through the shared case-insensitive owner lookup rather than an
    // exact `by_tag` match, so the key is found whichever casing the owner's
    // row happens to carry.
    const user = await findOwnerUser(ctx.db);
    const key = (user?.openrouterApiKey ?? "").trim();
    return key.length > 0 ? key : null;
  },
});
