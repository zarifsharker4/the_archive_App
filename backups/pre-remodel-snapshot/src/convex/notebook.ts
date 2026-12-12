import { v } from "convex/values";
import type { Doc } from "./_generated/dataModel";
import { mutation, query } from "./_generated/server";
import { requireUser } from "./util";

/**
 * NOTEBOOK — the free, everyday notebook behind The Grid tile.
 *
 * It supersedes the hidden Pro-only Voice Notebook: every signed-in member
 * (guests included) can create, edit, pin, tag, export and delete notes, and
 * dictation runs in the browser. Nothing here calls `requirePro`, so there is
 * no paid wall and no ad gate on the write path.
 *
 * Ownership is re-checked on every read and write — a note id from another
 * account is never readable, patchable or deletable, even if it leaks.
 */

const MAX_TITLE_CHARS = 200;
const MAX_BODY_CHARS = 200_000;
const MAX_TAGS = 12;
const MAX_TAG_CHARS = 32;

/** Trim, de-duplicate (case-insensitively) and cap a tag list. */
function cleanTags(tags: string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of tags) {
    const tag = raw.trim().replace(/\s+/g, " ").slice(0, MAX_TAG_CHARS);
    if (!tag) continue;
    const key = tag.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(tag);
    if (out.length >= MAX_TAGS) break;
  }
  return out;
}

/** The caller's notes, pinned first, then most recently edited. */
export const list = query({
  args: {},
  handler: async (ctx): Promise<Doc<"notebooks">[]> => {
    const { userId } = await requireUser(ctx);
    const rows = await ctx.db
      .query("notebooks")
      .withIndex("by_owner", (q) => q.eq("ownerId", userId))
      .collect();
    return rows.sort((a, b) => {
      if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
      return b.updatedAt - a.updatedAt;
    });
  },
});

/** One note, for a deep link or a refresh; null when it is not the caller's. */
export const get = query({
  args: { id: v.id("notebooks") },
  handler: async (ctx, { id }): Promise<Doc<"notebooks"> | null> => {
    const { userId } = await requireUser(ctx);
    const row = await ctx.db.get(id);
    return row && row.ownerId === userId ? row : null;
  },
});

export const create = mutation({
  args: {
    title: v.optional(v.string()),
    body: v.optional(v.string()),
    tags: v.optional(v.array(v.string())),
    language: v.optional(v.string()),
  },
  handler: async (ctx, { title, body, tags, language }) => {
    const { userId, user } = await requireUser(ctx);
    const now = Date.now();
    return await ctx.db.insert("notebooks", {
      ownerId: userId,
      ownerTag: user.tag ?? "@anonymous",
      title: (title ?? "").trim().slice(0, MAX_TITLE_CHARS),
      body: (body ?? "").slice(0, MAX_BODY_CHARS),
      tags: cleanTags(tags ?? []),
      pinned: false,
      ...(language ? { language: language.slice(0, 32) } : {}),
      createdAt: now,
      updatedAt: now,
    });
  },
});

export const update = mutation({
  args: {
    id: v.id("notebooks"),
    title: v.string(),
    body: v.string(),
    tags: v.array(v.string()),
    language: v.optional(v.string()),
  },
  handler: async (ctx, { id, title, body, tags, language }) => {
    const { userId } = await requireUser(ctx);
    const row = await ctx.db.get(id);
    if (!row || row.ownerId !== userId) throw new Error("Note not found");
    await ctx.db.patch(id, {
      title: title.trim().slice(0, MAX_TITLE_CHARS),
      body: body.slice(0, MAX_BODY_CHARS),
      tags: cleanTags(tags),
      ...(language ? { language: language.slice(0, 32) } : {}),
      updatedAt: Date.now(),
    });
    return { ok: true, updatedAt: Date.now() };
  },
});

export const setPinned = mutation({
  args: { id: v.id("notebooks"), pinned: v.boolean() },
  handler: async (ctx, { id, pinned }) => {
    const { userId } = await requireUser(ctx);
    const row = await ctx.db.get(id);
    if (!row || row.ownerId !== userId) throw new Error("Note not found");
    await ctx.db.patch(id, { pinned, updatedAt: Date.now() });
    return { ok: true };
  },
});

export const remove = mutation({
  args: { id: v.id("notebooks") },
  handler: async (ctx, { id }) => {
    const { userId } = await requireUser(ctx);
    const row = await ctx.db.get(id);
    if (!row || row.ownerId !== userId) throw new Error("Note not found");
    await ctx.db.delete(id);
    return { ok: true };
  },
});
