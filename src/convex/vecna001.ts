import { getAuthUserId } from "@convex-dev/auth/server";
import { v } from "convex/values";
import {
  mutation,
  query,
  type MutationCtx,
  type QueryCtx,
} from "./_generated/server";
import { isOwnerTag } from "./util";
import { VECNA001_DEFAULT_API_KEY } from "../vecna001/config";

/**
 * Vecna001 key management — the only live part of the parked module.
 *
 * The remodeled OpenUltron is dormant: it is not mounted and nothing calls it.
 * This file exists for one Master Controls requirement only — the Dungeon
 * Master must be able to clear (and restore) the assistant's default API key
 * without editing source. No chat function lives here.
 *
 * The key itself is never returned in full: `getSettings` reports whether a key
 * is configured plus a masked hint.
 */

const ROW_KEY = "vecna001";

function mask(value: string): string {
  if (value.length <= 12) return "••••••";
  return `${value.slice(0, 6)}…${value.slice(-4)}`;
}

async function requireMasterOwner(ctx: MutationCtx) {
  const userId = await getAuthUserId(ctx);
  if (!userId) throw new Error("You must be signed in.");
  const user = await ctx.db.get(userId);
  if (!user || !isOwnerTag(user.tag)) {
    throw new Error("Only the Dungeon Master can manage the Vecna001 key.");
  }
  return userId;
}

async function readRow(ctx: { db: MutationCtx["db"] | QueryCtx["db"] }) {
  return await ctx.db
    .query("vecna001Settings")
    .withIndex("by_key", (q) => q.eq("key", ROW_KEY))
    .first();
}

/** Masked state for Master Controls. Master only; null for everyone else. */
export const getSettings = query({
  args: {},
  handler: async (ctx) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) return null;
    const user = await ctx.db.get(userId);
    if (!user || !isOwnerTag(user.tag)) return null;
    const row = await readRow(ctx);
    const cleared = row?.keyCleared ?? false;
    const active = row?.apiKey ?? (cleared ? null : VECNA001_DEFAULT_API_KEY);
    return {
      parked: true as const,
      provider: "APInex",
      baseUrl: "https://api.apinex.bond/v1",
      keyCleared: cleared,
      keySet: Boolean(active),
      hint: active ? mask(active) : null,
    };
  },
});

/** Clear the parked assistant's key. The module then has no credential. */
export const clearKey = mutation({
  args: {},
  handler: async (ctx) => {
    const userId = await requireMasterOwner(ctx);
    const row = await readRow(ctx);
    const now = Date.now();
    if (row) {
      await ctx.db.patch(row._id, {
        apiKey: undefined,
        keyCleared: true,
        updatedAt: now,
        updatedBy: userId,
      });
    } else {
      await ctx.db.insert("vecna001Settings", {
        key: ROW_KEY,
        keyCleared: true,
        updatedAt: now,
        updatedBy: userId,
      });
    }
    return { cleared: true };
  },
});

/** Restore the shipped default key after it was cleared. */
export const restoreKey = mutation({
  args: {},
  handler: async (ctx) => {
    const userId = await requireMasterOwner(ctx);
    const row = await readRow(ctx);
    const now = Date.now();
    if (row) {
      await ctx.db.patch(row._id, {
        apiKey: undefined,
        keyCleared: false,
        updatedAt: now,
        updatedBy: userId,
      });
    } else {
      await ctx.db.insert("vecna001Settings", {
        key: ROW_KEY,
        keyCleared: false,
        updatedAt: now,
        updatedBy: userId,
      });
    }
    return { restored: true };
  },
});
