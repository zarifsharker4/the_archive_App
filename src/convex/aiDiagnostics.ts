import { getAuthUserId } from "@convex-dev/auth/server";
import { v } from "convex/values";
import {
  internalMutation,
  mutation,
  query,
  type MutationCtx,
  type QueryCtx,
} from "./_generated/server";
import { isOwnerEmail, isOwnerTag } from "./util";

/**
 * "Why did this fail" — a short, owner-only log of recent AI failures.
 *
 * Every AI path already computes a precise diagnostic (`Provider (HTTP nnn):
 * reason`). Until now it was only ever shown to the one person who triggered
 * it, so a member reporting "the assistant is broken" left the owner guessing
 * between a bad key, an exhausted account and a retired model. The request
 * paths now write that same line here, and Master Controls renders the newest
 * fifteen with the key label and provider.
 *
 * Only the failure text is stored — never a key, a prompt or a reply.
 */

/** How many rows Master Controls shows. */
export const VISIBLE_LIMIT = 15;

/** Rows kept in the table; anything older is pruned on write. */
const RETAIN = 60;

async function isOwner(ctx: QueryCtx | MutationCtx): Promise<boolean> {
  const userId = await getAuthUserId(ctx);
  if (!userId) return false;
  const user = await ctx.db.get(userId);
  if (!user) return false;
  return isOwnerTag(user.tag) || isOwnerEmail(user.email);
}

/**
 * Record one failed AI call. Internal: only the server's own request paths can
 * write here, so a browser cannot pad or clear the owner's log.
 */
export const record = internalMutation({
  args: {
    provider: v.string(),
    status: v.number(),
    reason: v.string(),
    keyLabel: v.optional(v.string()),
    option: v.optional(v.string()),
    surface: v.string(),
  },
  handler: async (ctx, args) => {
    await ctx.db.insert("aiFailureLog", {
      provider: args.provider.slice(0, 80) || "AI provider",
      status: Math.max(0, Math.round(args.status)),
      reason: args.reason.slice(0, 240) || "the request failed",
      ...(args.keyLabel ? { keyLabel: args.keyLabel.slice(0, 80) } : {}),
      ...(args.option ? { option: args.option.slice(0, 40) } : {}),
      surface: args.surface.slice(0, 24),
      at: Date.now(),
    });

    const rows = await ctx.db
      .query("aiFailureLog")
      .withIndex("by_at")
      .order("desc")
      .take(RETAIN + 20);
    for (const row of rows.slice(RETAIN)) await ctx.db.delete(row._id);
    return { ok: true as const };
  },
});

/** The newest failures, for the Master Controls panel. Null for non-owners. */
export const recent = query({
  args: {},
  handler: async (ctx) => {
    if (!(await isOwner(ctx))) return null;
    const rows = await ctx.db
      .query("aiFailureLog")
      .withIndex("by_at")
      .order("desc")
      .take(VISIBLE_LIMIT);
    return rows.map((row) => ({
      id: row._id,
      provider: row.provider,
      status: row.status,
      reason: row.reason,
      keyLabel: row.keyLabel ?? null,
      option: row.option ?? null,
      surface: row.surface,
      at: row.at,
    }));
  },
});

/** Clear the log. Owner only. */
export const clear = mutation({
  args: {},
  handler: async (ctx) => {
    if (!(await isOwner(ctx))) {
      throw new Error("Only the Dungeon Master can clear the AI failure log.");
    }
    const rows = await ctx.db.query("aiFailureLog").take(200);
    for (const row of rows) await ctx.db.delete(row._id);
    return { ok: true as const, removed: rows.length };
  },
});
