import { ConvexError, v } from "convex/values";
import { Doc } from "./_generated/dataModel";
import { mutation, query } from "./_generated/server";
import { MAX_PAYLOAD_B64, MAX_THUMB_B64 } from "./posts.constants";
import { resolveUserByTag } from "./util";

/**
 * Public guest drops (Section 6 — cross-device guest delivery).
 *
 * A separate store from `ghostMessages`. Ghost drops are private-to-owner
 * (per-user inbox, no public download path). Guest drops are PUBLIC,
 * indexed by target tag, and mirrored server-side (when small enough) so any
 * device can fetch + download them without the receiver being signed in.
 *
 * File BYTES still live primarily in the uploader's local vault; Convex only
 * stores the metadata plus an optional inlined base64 payload (within the
 * relay cap) so Device B can download it directly.
 */

const guestAttachment = v.object({
  fileName: v.string(),
  mime: v.string(),
  originalSize: v.number(),
  compressedSize: v.number(),
  // Convex Storage id — universal cross-device download (see `files.ts`).
  storageId: v.optional(v.id("_storage")),
  payload: v.optional(v.string()),
  thumb: v.optional(v.string()),
  // When set, this drop is PIN-locked and the payload is not publicly
  // downloadable without the PIN (hash-only is stored; PIN itself never
  // leaves the uploader's device).
  pinHash: v.optional(v.string()),
  onDeviceOnly: v.boolean(),
});

export const sendGuestDrop = mutation({
  args: {
    toTag: v.string(),
    body: v.optional(v.string()),
    attachment: v.optional(guestAttachment),
  },
  handler: async (ctx, { toTag, body, attachment }) => {
    const target = await resolveUserByTag(ctx.db, toTag);
    if (!target || !target.tag) {
      throw new ConvexError("Ghost box not found for this tag");
    }
    if (!body?.trim() && !attachment) {
      throw new ConvexError("Write something or attach a file");
    }
    if (body && body.length > 1000) {
      throw new ConvexError("Message too long (max 1000 chars)");
    }
    if (attachment) {
      if (attachment.payload && attachment.payload.length > MAX_PAYLOAD_B64) {
        throw new ConvexError("File too large for the anonymous relay");
      }
      if (attachment.thumb && attachment.thumb.length > MAX_THUMB_B64) {
        throw new ConvexError("Preview too large");
      }
    }

    const id = await ctx.db.insert("guestDrops", {
      toTag: target.tag,
      body: body?.trim() || undefined,
      attachment,
      colorSeed: Math.floor(Math.random() * 360),
      createdAt: Date.now(),
    });

    return { id };
  },
});

/**
 * Public listing — anyone (signed in or not) can fetch the last N guest drops
 * for a tag. No auth required.
 */
export const listByTag = query({
  args: { tag: v.string(), limit: v.optional(v.number()) },
  handler: async (ctx, { tag, limit = 60 }) => {
    const rows = await ctx.db
      .query("guestDrops")
      .withIndex("by_tag", (q) => q.eq("toTag", tag))
      .order("desc")
      .take(limit);
    return rows;
  },
});

/**
 * Public fetch of a single guest drop by id — used by the download/preview
 * flow on Device B. Returns the metadata + inlined payload (if any) so the
 * receiver can reconstruct the file without being the tag owner.
 */
export const getById = query({
  args: { id: v.id("guestDrops") },
  handler: async (ctx, { id }) => {
    const row = await ctx.db.get(id);
    if (!row) return null;
    return row;
  },
});

export type GuestDrop = Doc<"guestDrops">;
