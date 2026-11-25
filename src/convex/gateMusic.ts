import { v } from "convex/values";
import { mutation, query, type MutationCtx } from "./_generated/server";
import { isOwnerTag, requireUser } from "./util";

/**
 * BEYOND THE GATE — the manifesto's background-music master.
 *
 * One optional audio file, uploaded by the Dungeon Master from Master Controls
 * → "Beyond The Gate Music File" and served from Convex Storage. The public
 * `/beyond-the-gate` page reads `get` without a session: the manifesto is a
 * guest-facing page, so the query must resolve before (or without) a sign-in.
 *
 * Only audio is accepted, the size is bounded, and replacing a master deletes
 * the previous blob so re-uploads never accumulate storage. Every write is
 * Master-only and re-checked server-side.
 */

const KEY = "beyond-the-gate.music";

/** 32 MB — a comfortable ceiling for a looping ambient master. */
const MAX_BYTES = 32 * 1024 * 1024;

const AUDIO_MIME_RE = /^audio\/[a-z0-9.+-]+$/i;

export interface GateMusicFile {
  url: string;
  fileName: string;
  mime: string;
  bytes: number;
  uploadedAt: number;
}

async function requireMaster(ctx: MutationCtx): Promise<string> {
  const { userId, user } = await requireUser(ctx);
  if (!isOwnerTag(user.tag)) {
    throw new Error("Only the Dungeon Master can change the Beyond The Gate music file.");
  }
  return userId;
}

/**
 * Public read of the current master. Returns null when nothing has been
 * uploaded yet (or the blob vanished), so `/beyond-the-gate` can fall back to
 * the packaged track without ever throwing.
 */
export const get = query({
  args: {},
  handler: async (ctx): Promise<GateMusicFile | null> => {
    const row = await ctx.db
      .query("gateMusic")
      .withIndex("by_key", (q) => q.eq("key", KEY))
      .first();
    if (!row) return null;
    const url = await ctx.storage.getUrl(row.storageId);
    if (!url) return null;
    return {
      url,
      fileName: row.fileName,
      mime: row.mime,
      bytes: row.bytes,
      uploadedAt: row.uploadedAt,
    };
  },
});

/** Upload target for the master. Dungeon Master only. */
export const uploadUrl = mutation({
  args: {},
  handler: async (ctx) => {
    await requireMaster(ctx);
    return await ctx.storage.generateUploadUrl();
  },
});

/**
 * Bind an uploaded blob as the manifesto's track, replacing any previous one.
 *
 * Size and MIME come from Convex's own metadata, not the client's claim, so a
 * mislabelled upload cannot masquerade as audio.
 */
export const attach = mutation({
  args: {
    storageId: v.id("_storage"),
    fileName: v.string(),
  },
  handler: async (ctx, { storageId, fileName }) => {
    const userId = await requireMaster(ctx);

    const meta = await ctx.db.system.get(storageId);
    if (!meta) throw new Error("That upload was not found — try again.");
    if (meta.size <= 0) throw new Error("That file is empty.");
    if (meta.size > MAX_BYTES) {
      throw new Error("That track is larger than the 32 MB limit.");
    }
    if (!AUDIO_MIME_RE.test(meta.contentType ?? "")) {
      throw new Error("That file is not audio — upload an MP3, OGG, WAV, M4A or AAC file.");
    }

    const cleanName =
      fileName.trim().replace(/[\\/]+/g, " ").slice(0, 120) || "beyond-the-gate.mp3";
    const patch = {
      key: KEY,
      storageId,
      fileName: cleanName,
      mime: meta.contentType ?? "audio/mpeg",
      bytes: meta.size,
      uploadedAt: Date.now(),
      uploadedBy: userId,
    };

    const existing = await ctx.db
      .query("gateMusic")
      .withIndex("by_key", (q) => q.eq("key", KEY))
      .first();

    if (existing) {
      if (existing.storageId !== storageId) {
        await ctx.storage.delete(existing.storageId);
      }
      await ctx.db.patch(existing._id, patch);
    } else {
      await ctx.db.insert("gateMusic", patch);
    }

    return { fileName: cleanName, bytes: meta.size };
  },
});

/** Remove the master and its bytes; `/beyond-the-gate` falls back again. */
export const remove = mutation({
  args: {},
  handler: async (ctx) => {
    await requireMaster(ctx);
    const row = await ctx.db
      .query("gateMusic")
      .withIndex("by_key", (q) => q.eq("key", KEY))
      .first();
    if (!row) return { removed: false };
    await ctx.storage.delete(row.storageId);
    await ctx.db.delete(row._id);
    return { removed: true };
  },
});
