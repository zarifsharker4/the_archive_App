import { v } from "convex/values";
import { requireUser } from "./util";
import { internalMutation, mutation, query } from "./_generated/server";
import { Doc, Id } from "./_generated/dataModel";

/**
 * Hellfire Burn Notes (Specification Section 9.1).
 *
 * A note destroys itself the moment it is read (`burnOnRead`) and/or when its
 * hard 24-hour expiry passes. Expiry is computed server-side from `createdAt`
 * and can never be extended.
 *
 * The row survives destruction as a tombstone (`destroyed: true`) so a second
 * reader sees "this note burned" instead of "not found" — that distinction
 * matters when the account holder is checking whether a decoy is real.
 */

export const BURN_TTL_MS = 24 * 60 * 60 * 1000; // 24 hours, hard

/** The caller's burn notes, live ones first. */
export const listBurnNotes = query({
  args: {},
  handler: async (ctx): Promise<Doc<"burnNotes">[]> => {
    const { userId } = await requireUser(ctx);
    const rows = await ctx.db
      .query("burnNotes")
      .withIndex("by_owner", (q) => q.eq("ownerId", userId))
      .collect();
    return rows.sort((a, b) => b.createdAt - a.createdAt);
  },
});

export const createBurnNote = mutation({
  args: {
    title: v.string(),
    body: v.string(),
    burnOnRead: v.optional(v.boolean()),
    expiresInHours: v.optional(v.number()),
  },
  handler: async (ctx, { title, body, burnOnRead, expiresInHours }): Promise<Id<"burnNotes">> => {
    const { userId, user } = await requireUser(ctx);
    const cleanTitle = title.trim();
    const cleanBody = body.trim();
    if (!cleanTitle) throw new Error("Give the note a title");
    if (!cleanBody) throw new Error("The note body is empty");

    // Expiry is capped at the 24h hard TTL and cannot be pushed out.
    const hours = Math.min(Math.max(expiresInHours ?? BURN_TTL_MS / 3_600_000, 1), 24);
    const createdAt = Date.now();
    return await ctx.db.insert("burnNotes", {
      ownerId: userId,
      ownerTag: user.tag ?? "@anonymous",
      title: cleanTitle.slice(0, 120),
      body: cleanBody,
      burnOnRead: burnOnRead ?? true,
      expiresAt: createdAt + hours * 3_600_000,
      destroyed: false,
      readCount: 0,
      createdAt,
    });
  },
});

/**
 * Read a note. This is the destructive read: if the note is armed to burn on
 * first read, the body is wiped inside the same transaction, so a second read
 * (even a concurrent one) can never recover it.
 */
export const readBurnNote = mutation({
  args: { id: v.id("burnNotes") },
  handler: async (ctx, { id }) => {
    const { userId } = await requireUser(ctx);
    const note = await ctx.db.get(id);
    if (!note || note.ownerId !== userId) throw new Error("Note not found");

    if (note.destroyed) {
      return {
        _id: note._id,
        title: note.title,
        body: "",
        destroyed: true as const,
        reason: note.destroyedReason ?? "burned",
        burnedAt: note.destroyedAt ?? note.createdAt,
        expiresAt: note.expiresAt ?? null,
      };
    }

    const now = Date.now();
    const expired = !!note.expiresAt && now >= note.expiresAt;
    const burn = note.burnOnRead || expired;

    if (burn) {
      const reason = expired ? "expired after 24h" : "burned on first read";
      await ctx.db.patch(note._id, {
        body: "",
        destroyed: true,
        destroyedAt: now,
        destroyedReason: reason,
        readAt: note.readAt ?? now,
        readCount: note.readCount + 1,
      });
      return {
        _id: note._id,
        title: note.title,
        // The content is handed back exactly once, in this response.
        body: note.body,
        destroyed: true as const,
        reason,
        burnedAt: now,
        expiresAt: note.expiresAt ?? null,
      };
    }

    await ctx.db.patch(note._id, {
      readAt: now,
      readCount: note.readCount + 1,
    });
    return {
      _id: note._id,
      title: note.title,
      body: note.body,
      destroyed: false as const,
      reason: "",
      burnedAt: null,
      expiresAt: note.expiresAt ?? null,
    };
  },
});

/** Manually destroy a note without reading it (owner-initiated burn). */
export const burnNow = mutation({
  args: { id: v.id("burnNotes") },
  handler: async (ctx, { id }): Promise<{ ok: true }> => {
    const { userId } = await requireUser(ctx);
    const note = await ctx.db.get(id);
    if (!note || note.ownerId !== userId) throw new Error("Note not found");
    if (note.destroyed) return { ok: true };
    await ctx.db.patch(note._id, {
      body: "",
      destroyed: true,
      destroyedAt: Date.now(),
      destroyedReason: "burned manually",
    });
    return { ok: true };
  },
});

export const deleteBurnNote = mutation({
  args: { id: v.id("burnNotes") },
  handler: async (ctx, { id }): Promise<{ ok: true }> => {
    const { userId } = await requireUser(ctx);
    const note = await ctx.db.get(id);
    if (!note || note.ownerId !== userId) throw new Error("Note not found");
    await ctx.db.delete(note._id);
    return { ok: true };
  },
});

/** Cron target: destroy every note past its hard expiry. */
export const purgeExpired = internalMutation({
  args: {},
  handler: async (ctx): Promise<{ purged: number }> => {
    const now = Date.now();
    let purged = 0;
    for (const note of await ctx.db.query("burnNotes").collect()) {
      if (note.destroyed || !note.expiresAt) continue;
      if (now < note.expiresAt) continue;
      await ctx.db.patch(note._id, {
        body: "",
        destroyed: true,
        destroyedAt: now,
        destroyedReason: "expired after 24h",
      });
      purged += 1;
    }
    return { purged };
  },
});