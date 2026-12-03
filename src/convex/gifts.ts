import { v } from "convex/values";
import { mutation, query } from "./_generated/server";
import { requireUser, resolveUserByTag } from "./util";

/**
 * Send Gifts — bread/roti (রুটি), banana (কলা) and the rest of the catalog.
 *
 * Gifts are messages, not payments: no coins move, so this table is independent
 * of the device-local coin store. Delivery is server-side so the recipient sees
 * the gift on any device, with the fixed Archive attribution line.
 */

export const GIFT_CATALOG = [
  { id: "bread", label: "Bread / Roti (রুটি)" },
  { id: "banana", label: "Banana (কলা)" },
  { id: "rose", label: "Rose" },
  { id: "coin-pouch", label: "Coin pouch" },
  { id: "star", label: "Lucky star" },
] as const;

export const GIFT_CAPTION = "Sent by Mystery Box or Gift — we don't know why";

export const sendGift = mutation({
  args: {
    toTag: v.string(),
    gift: v.string(),
    message: v.optional(v.string()),
  },
  handler: async (ctx, { toTag, gift, message }) => {
    const { userId, user } = await requireUser(ctx);
    const target = await resolveUserByTag(ctx.db, toTag.trim());
    if (!target) {
      return { ok: false as const, error: `No account found for ${toTag.trim()}.` };
    }
    if (target._id === userId) {
      return { ok: false as const, error: "You cannot send a gift to yourself." };
    }
    const entry = GIFT_CATALOG.find((item) => item.id === gift);
    if (!entry) {
      return { ok: false as const, error: "Pick a gift from the catalog." };
    }
    const note = (message ?? "").trim().slice(0, 280);

    await ctx.db.insert("gifts", {
      fromId: userId,
      fromTag: user.tag ?? "@member",
      toId: target._id,
      toTag: target.tag ?? toTag.trim(),
      gift: entry.id,
      ...(note ? { message: note } : {}),
      caption: GIFT_CAPTION,
      createdAt: Date.now(),
    });

    return { ok: true as const, gift: entry.id, to: target.tag ?? toTag.trim() };
  },
});

export const giftsInbox = query({
  args: {},
  handler: async (ctx) => {
    try {
      const { userId } = await requireUser(ctx);
      return await ctx.db
        .query("gifts")
        .withIndex("by_recipient", (q) => q.eq("toId", userId))
        .order("desc")
        .take(30);
    } catch {
      return [];
    }
  },
});

export const giftsSent = query({
  args: {},
  handler: async (ctx) => {
    try {
      const { userId } = await requireUser(ctx);
      return await ctx.db
        .query("gifts")
        .withIndex("by_sender", (q) => q.eq("fromId", userId))
        .order("desc")
        .take(30);
    } catch {
      return [];
    }
  },
});
