import { getAuthUserId } from "@convex-dev/auth/server";
import { ConvexError, v } from "convex/values";
import { mutation, query } from "./_generated/server";

/**
 * The Cerebro Studio community template marketplace.
 *
 * A template is a portable edit recipe: track layout, timings, trims, speed
 * ramps, keyframes, grades, chroma settings and effect ids. Media is *not*
 * uploaded — object URLs point at the author's own device and would be dead on
 * another machine — so applying a template to fresh footage is the intended
 * workflow, and the UI says so plainly.
 *
 * Safety and hygiene:
 *   • only a signed-in member can publish, and only the author can delete;
 *   • names/descriptions are length-capped and the payload is size-capped, so
 *     the marketplace cannot be used as free blob storage;
 *   • the payload is parsed on write and must be `{ clips: [...] }` with a
 *     sane clip count — a malformed template fails at publish time, not in a
 *     stranger's editor;
 *   • `uses` is a counter only; it never gates access to a template.
 */

const MAX_NAME = 60;
const MAX_DESCRIPTION = 280;
const MAX_PAYLOAD = 200_000; // ~200 KB of JSON, far more than a 30s edit needs
const MAX_CLIPS = 120;

/** Public browse: newest first, no private fields, capped page size. */
export const list = query({
  args: { limit: v.optional(v.number()) },
  handler: async (ctx, { limit }) => {
    const take = Math.min(60, Math.max(1, limit ?? 24));
    const rows = await ctx.db
      .query("cerebroTemplates")
      .withIndex("by_createdAt")
      .order("desc")
      .take(take);
    return rows.map((row) => ({
      id: row._id,
      name: row.name,
      description: row.description,
      authorTag: row.authorTag,
      clipCount: row.clipCount,
      uses: row.uses,
      createdAt: row.createdAt,
      payload: row.payload,
      mine: false as boolean,
    }));
  },
});

/** The caller's own templates, for the "My uploads" tab. */
export const mine = query({
  args: {},
  handler: async (ctx) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) return [];
    const rows = await ctx.db
      .query("cerebroTemplates")
      .withIndex("by_author", (q) => q.eq("authorId", userId))
      .order("desc")
      .take(60);
    return rows.map((row) => ({
      id: row._id,
      name: row.name,
      description: row.description,
      authorTag: row.authorTag,
      clipCount: row.clipCount,
      uses: row.uses,
      createdAt: row.createdAt,
      payload: row.payload,
      mine: true as boolean,
    }));
  },
});

/** Validate a payload and return its clip count, or throw a readable error. */
function validatePayload(raw: string): number {
  if (raw.length > MAX_PAYLOAD) {
    throw new ConvexError("That template is too large to publish (max 200 KB).");
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new ConvexError("That template payload is not valid JSON.");
  }
  const clips = (parsed as { clips?: unknown })?.clips;
  if (!Array.isArray(clips) || clips.length === 0) {
    throw new ConvexError("Add at least one clip before publishing a template.");
  }
  if (clips.length > MAX_CLIPS) {
    throw new ConvexError(`Templates are limited to ${MAX_CLIPS} clips.`);
  }
  for (const clip of clips) {
    const entry = clip as { track?: unknown; duration?: unknown };
    if (
      !entry ||
      typeof entry !== "object" ||
      typeof entry.track !== "string" ||
      typeof entry.duration !== "number"
    ) {
      throw new ConvexError("That template contains a malformed clip.");
    }
  }
  return clips.length;
}

/** Publish the caller's current timeline as a community template. */
export const publish = mutation({
  args: {
    name: v.string(),
    description: v.string(),
    payload: v.string(),
  },
  handler: async (ctx, { name, description, payload }) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) throw new ConvexError("Sign in to publish a template.");
    const user = await ctx.db.get(userId);
    if (!user) throw new ConvexError("Sign in to publish a template.");

    const cleanName = name.trim().slice(0, MAX_NAME);
    if (cleanName.length < 2) {
      throw new ConvexError("Give the template a name first.");
    }
    const clipCount = validatePayload(payload);

    // One member may publish at most 40 templates; beyond that the hub turns
    // into a personal dump and crowding out other authors.
    const existing = await ctx.db
      .query("cerebroTemplates")
      .withIndex("by_author", (q) => q.eq("authorId", userId))
      .take(41);
    if (existing.length >= 40) {
      throw new ConvexError(
        "You have published 40 templates — delete one before adding another.",
      );
    }

    const id = await ctx.db.insert("cerebroTemplates", {
      name: cleanName,
      description: description.trim().slice(0, MAX_DESCRIPTION),
      authorId: userId,
      authorTag: user.tag ?? user.name ?? "member",
      payload,
      clipCount,
      uses: 0,
      createdAt: Date.now(),
    });
    return { id, clipCount };
  },
});

/** Remove one of the caller's own templates. */
export const remove = mutation({
  args: { id: v.id("cerebroTemplates") },
  handler: async (ctx, { id }) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) throw new ConvexError("Sign in first.");
    const row = await ctx.db.get(id);
    if (!row) return { removed: false };
    if (row.authorId !== userId) {
      throw new ConvexError("You can only delete your own templates.");
    }
    await ctx.db.delete(id);
    return { removed: true };
  },
});

/** Count an application. Never blocks or changes the template itself. */
export const recordUse = mutation({
  args: { id: v.id("cerebroTemplates") },
  handler: async (ctx, { id }) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) throw new ConvexError("Sign in first.");
    const row = await ctx.db.get(id);
    if (!row) return { uses: 0 };
    await ctx.db.patch(id, { uses: row.uses + 1 });
    return { uses: row.uses + 1 };
  },
});
