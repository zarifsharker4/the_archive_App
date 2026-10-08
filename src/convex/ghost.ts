import { ConvexError, v } from "convex/values";
import { Doc } from "./_generated/dataModel";
import { mutation, query } from "./_generated/server";
import { MAX_PAYLOAD_B64, MAX_THUMB_B64 } from "./posts.constants";
import { normalizeTag, requireUser, resolveUserByTag } from "./util";

const BODY_MAX = 1000;

/**
 * Attachment shape. Kept in lockstep with the `attachment` validator in
 * `schema.ts` so a client payload can never be rejected (or accepted) for a
 * different reason than the frontend expects.
 */
const ghostAttachment = {
  fileName: v.string(),
  mime: v.string(),
  originalSize: v.number(),
  compressedSize: v.number(),
  // Convex Storage id — universal cross-device download (see `files.ts`).
  storageId: v.optional(v.id("_storage")),
  payload: v.optional(v.string()),
  thumb: v.optional(v.string()),
  pinHash: v.optional(v.string()),
  onDeviceOnly: v.boolean(),
};

/** The exact shape `schema.ts` stores on a ghost message. */
type StoredAttachment = NonNullable<Doc<"ghostMessages">["attachment"]>;

/**
 * Normalise a client attachment: optional members are only copied when they
 * actually carry a value. Sending explicit `undefined` for optional fields is
 * legal, but normalising here guarantees the stored document is identical no
 * matter which client (guest page, inbox form, composer) produced it.
 */
function cleanAttachment(attachment: StoredAttachment): StoredAttachment {
  const clean: StoredAttachment = {
    fileName: attachment.fileName,
    mime: attachment.mime,
    originalSize: attachment.originalSize,
    compressedSize: attachment.compressedSize,
    onDeviceOnly: attachment.onDeviceOnly,
  };
  if (attachment.storageId) clean.storageId = attachment.storageId;
  if (attachment.payload) clean.payload = attachment.payload;
  if (attachment.thumb) clean.thumb = attachment.thumb;
  if (attachment.pinHash) clean.pinHash = attachment.pinHash;
  return clean;
}

// ── Public (no sign-in) ─────────────────────────────────────────────────────

/** Anyone with a /ghost/:tag link can drop an anonymous message or file. */
export const send = mutation({
  args: {
    toTag: v.string(),
    body: v.optional(v.string()),
    attachment: v.optional(v.object(ghostAttachment)),
  },
  handler: async (ctx, { toTag, body, attachment }) => {
    // ── Validation ────────────────────────────────────────────────────────
    // Every rejection below is a `ConvexError`, so the client receives the
    // human-readable text instead of the opaque
    // "[CONVEX M(ghost:send)] Server Error / Called by client" wrapper.
    const normalized = normalizeTag(toTag);
    if (!normalized) {
      throw new ConvexError("Enter a recipient @tag");
    }
    const trimmedBody = body?.trim() ?? "";
    if (!trimmedBody && !attachment) {
      throw new ConvexError("Write something or attach a file");
    }
    if (trimmedBody.length > BODY_MAX) {
      throw new ConvexError("Message too long (max 1000 chars)");
    }

    const clean = attachment ? cleanAttachment(attachment) : undefined;
    if (clean) {
      if (!clean.fileName?.trim()) {
        throw new ConvexError("Attachment needs a file name");
      }
      if (clean.payload && clean.payload.length > MAX_PAYLOAD_B64) {
        throw new ConvexError(
          "File too large for the anonymous relay — attach it through the composer instead.",
        );
      }
      if (clean.thumb && clean.thumb.length > MAX_THUMB_B64) {
        throw new ConvexError("Preview too large");
      }
    }

    // ── Resolve the recipient ─────────────────────────────────────────────
    const to = await resolveUserByTag(ctx.db, normalized);
    if (!to || !to.tag) {
      throw new ConvexError(
        `No inbox found for ${normalized} — check the tag and try again.`,
      );
    }

    const id = await ctx.db.insert("ghostMessages", {
      toId: to._id,
      toTag: to.tag,
      body: trimmedBody || undefined,
      attachment: clean,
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
