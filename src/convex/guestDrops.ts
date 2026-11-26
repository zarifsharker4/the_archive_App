import { ConvexError, v } from "convex/values";
import { Doc } from "./_generated/dataModel";
import { mutation, query } from "./_generated/server";
import {
  attachmentInput,
  readableFailure,
  sanitizeAttachment,
} from "./attachments";
import { acceptsAnonymousDrops } from "./inboxSettings";
import { normalizeTag, resolveUserByTag } from "./util";

/**
 * Public guest drops (Section 6 — cross-device guest delivery).
 *
 * A separate store from `ghostMessages`. Nina Project messages are
 * private-to-owner (per-user inbox, no public download path). Guest drops are
 * PUBLIC, indexed by target tag, and carry a Convex Storage id so any device
 * can fetch + download the file without the receiver being signed in. Small
 * payloads are additionally inlined as base64 within the relay cap, which is
 * the fallback when the storage upload failed.
 */

export const sendGuestDrop = mutation({
  args: {
    toTag: v.string(),
    body: v.optional(v.string()),
    // Tolerant incoming shape, normalised below — see `attachments.ts` for why
    // the validator cannot be strict here.
    attachment: v.optional(v.object(attachmentInput)),
  },
  handler: async (ctx, { toTag, body, attachment }) => {
    try {
      // Payload first: a person who typed a tag but no text should be told
      // about the missing text, not about the tag lookup.
      if (!body?.trim() && !attachment) {
        throw new ConvexError("Write something or attach a file");
      }
      if (body && body.length > 1000) {
        throw new ConvexError("Message too long (max 1000 chars)");
      }

      const clean = await sanitizeAttachment(ctx, attachment);

      const target = await resolveUserByTag(ctx.db, toTag);
      if (!target || !target.tag) {
        throw new ConvexError(
          `No inbox found for ${normalizeTag(toTag) || toTag} — check the tag and try again.`,
        );
      }

      // Public guest drops are the other anonymous delivery route. The same
      // Inbox Settings switch that guards `ghost.send` must guard this one, so
      // "anonymous off" is not bypassable by using /ghost/:tag.
      if (!(await acceptsAnonymousDrops(ctx, target._id))) {
        throw new ConvexError(
          `${target.tag} has turned anonymous drops off. Nothing was sent.`,
        );
      }

      const id = await ctx.db.insert("guestDrops", {
        toTag: target.tag,
        body: body?.trim() || undefined,
        attachment: clean,
        colorSeed: Math.floor(Math.random() * 360),
        createdAt: Date.now(),
      });

      return { id };
    } catch (err) {
      throw readableFailure(err, "Could not deliver the drop");
    }
  },
});

/**
 * Public listing — anyone (signed in or not) can fetch the last N guest drops
 * for a tag. No auth required.
 */
export const listByTag = query({
  args: { tag: v.string(), limit: v.optional(v.number()) },
  handler: async (ctx, { tag, limit = 60 }) => {
    // Stored as the canonical spelling, so the lookup must normalise too.
    const normalized = normalizeTag(tag);
    if (!normalized) return [];
    const rows = await ctx.db
      .query("guestDrops")
      .withIndex("by_tag", (q) => q.eq("toTag", normalized))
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
