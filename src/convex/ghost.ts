import { v } from "convex/values";
import { Doc } from "./_generated/dataModel";
import { mutation, query } from "./_generated/server";
import { MAX_PAYLOAD_B64, MAX_THUMB_B64 } from "./posts.constants";
import { normalizeTag, requireUser, resolveUserByTag } from "./util";

const BODY_MAX = 1000;

const ghostAttachment = {
  fileName: v.string(),
  mime: v.string(),
  originalSize: v.number(),
  compressedSize: v.number(),
  // Convex Storage id — universal cross-device download (see `files.ts`).
  storageId: v.optional(v.id("_storage")),
  payload: v.optional(v.string()),
  thumb: v.optional(v.string()),
  onDeviceOnly: v.boolean(),
};

// ── Public (no sign-in) ─────────────────────────────────────────────────────

/** Anyone with a /ghost/:tag link can drop an anonymous message or file. */
export const send = mutation({
  args: {
    toTag: v.string(),
    body: v.optional(v.string()),
    attachment: v.optional(v.object(ghostAttachment)),
  },
  handler: async (ctx, { toTag, body, attachment }) => {
    if (!normalizeTag(toTag)) {
      throw new Error("Enter a recipient @tag");
    }
    const to = await resolveUserByTag(ctx.db, toTag);
    if (!to || !to.tag) {
      throw new Error(
        `No inbox found for ${normalizeTag(toTag)} — check the tag and try again.`,
      );
    }
    if (!body?.trim() && !attachment) {
      throw new Error("Write something or attach a file");
    }
    if (body && body.length > BODY_MAX) {
      throw new Error("Message too long (max 1000 chars)");
    }
    if (attachment) {
      if (!attachment.fileName?.trim()) {
        throw new Error("Attachment needs a file name");
      }
      if (attachment.payload && attachment.payload.length > MAX_PAYLOAD_B64) {
        throw new Error(
          "File too large for the anonymous relay — attach it through the composer instead.",
        );
      }
      if (attachment.thumb && attachment.thumb.length > MAX_THUMB_B64) {
        throw new Error("Preview too large");
      }
    }

    const id = await ctx.db.insert("ghostMessages", {
      toId: to._id,
      toTag: to.tag,
      body: body?.trim() || undefined,
      attachment,
      colorSeed: Math.floor(Math.random() * 360),
      opened: false,
      createdAt: Date.now(),
    });
    return { id };
  },
});

// ── Receiver (signed in) ────────────────────────────────────────────────────

export const listInbox = query({
  args: {},
  handler: async (ctx) => {
    const { userId } = await requireUser(ctx);
    const rows = await ctx.db
      .query("ghostMessages")
      .withIndex("by_to_time", (q) => q.eq("toId", userId))
      .order("desc")
      .take(100);
    return rows;
  },
});

export const unreadCount = query({
  args: {},
  handler: async (ctx) => {
    const { userId } = await requireUser(ctx);
    const rows = await ctx.db
      .query("ghostMessages")
      .withIndex("by_to_time", (q) => q.eq("toId", userId))
      .filter((q) => q.eq(q.field("opened"), false))
      .collect();
    return rows.length;
  },
});

export const markRead = mutation({
  args: {},
  handler: async (ctx) => {
    const { userId } = await requireUser(ctx);
    const unread = await ctx.db
      .query("ghostMessages")
      .withIndex("by_to_time", (q) => q.eq("toId", userId))
      .filter((q) => q.eq(q.field("opened"), false))
      .collect();
    for (const m of unread) {
      await ctx.db.patch(m._id, { opened: true });
    }
  },
});

export const remove = mutation({
  args: { id: v.id("ghostMessages") },
  handler: async (ctx, { id }) => {
    const { userId } = await requireUser(ctx);
    const message = await ctx.db.get(id);
    if (!message) return;
    if (message.toId !== userId) throw new Error("Not your ghost inbox");
    await ctx.db.delete(id);
  },
});

export type GhostMessage = Doc<"ghostMessages">;
