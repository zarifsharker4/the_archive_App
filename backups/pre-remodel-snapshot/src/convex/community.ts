import { v } from "convex/values";
import { DatabaseWriter } from "./_generated/server";
import { internalMutation, mutation, query } from "./_generated/server";
import { registerStoredFile } from "./files";
import { isOwnerTag, requireUser } from "./util";

const TITLE_MAX = 140;
const DESC_MAX = 1000;
const FILE_TTL_MS = 24 * 60 * 60 * 1000;
/** Hard per-file ceiling, enforced here as well as in the browser. */
const MAX_FILE_BYTES = 200 * 1024 * 1024;
/** Inlined base64 cap; matches MAX_INLINE_B64 in lib/community-storage.ts. */
const MAX_INLINE_B64 = 850_000;

/** Community wall: open requests + live files, newest first. */
export const list = query({
  args: {},
  handler: async (ctx) => {
    const rows = await ctx.db
      .query("communityFiles")
      .withIndex("by_created")
      .order("desc")
      .take(200);
    const now = Date.now();
    return rows
      .filter((r) => !r.purged && (r.kind === "request" || r.purgeAt > now))
      .map((r) => ({
        _id: r._id,
        ownerTag: r.ownerTag,
        kind: r.kind,
        title: r.title,
        description: r.description ?? null,
        fileName: r.fileName ?? null,
        mime: r.mime ?? null,
        size: r.size ?? null,
        storageKey: r.storageKey ?? null,
        storageId: r.storageId ?? null,
        payload: r.payload ?? null,
        downloadable: r.payload || r.storageId ? true : (r.downloadable ?? false),
        purgeAt: r.purgeAt,
        downloads: r.downloads,
        createdAt: r.createdAt,
      }));
  },
});

/** Post a plain request (no file). Persists until deleted by its author. */
export const createRequest = mutation({
  args: { title: v.string(), description: v.optional(v.string()) },
  handler: async (ctx, { title, description }) => {
    const { userId, user } = await requireUser(ctx);
    const t = title.trim();
    if (t.length < 3) throw new Error("Give your request a title (3+ chars)");
    if (t.length > TITLE_MAX) throw new Error(`Title must be under ${TITLE_MAX} chars`);
    const d = description?.trim().slice(0, DESC_MAX) || undefined;
    const id = await ctx.db.insert("communityFiles", {
      ownerId: userId,
      ownerTag: user.tag ?? "anonymous",
      kind: "request",
      title: t,
      description: d,
      purgeAt: Date.now() + FILE_TTL_MS,
      purged: false,
      downloads: 0,
      createdAt: Date.now(),
    });
    return id;
  },
});

/**
 * Register a shared file.
 *
 * The canonical bytes live in Convex Storage (`storageId`) so ANY device can
 * download them, including signed-out guests. `payload` remains as a fallback
 * for files small enough to fit the relay cap, and `storageKey` is only the
 * uploader's local cache. Local-only files are the last resort.
 *
 * Hard 24h TTL: purgeAt is computed server-side and cannot be extended.
 */
export const registerFile = mutation({
  args: {
    title: v.string(),
    description: v.optional(v.string()),
    fileName: v.string(),
    mime: v.string(),
    size: v.number(),
    storageKey: v.string(),
    storageId: v.optional(v.id("_storage")),
    payload: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const { userId, user } = await requireUser(ctx);
    const t = args.title.trim();
    if (t.length < 3) throw new Error("Give your file a title (3+ chars)");
    if (t.length > TITLE_MAX) throw new Error(`Title must be under ${TITLE_MAX} chars`);
    if (args.size <= 0) throw new Error("Empty file");
    if (args.size > MAX_FILE_BYTES) {
      throw new Error("That file is over the 200 MB limit");
    }
    if (args.payload && args.payload.length > MAX_INLINE_B64) {
      throw new Error("Inline payload exceeds the relay cap");
    }
    if (!args.storageId && !args.payload && args.size > MAX_INLINE_B64) {
      throw new Error(
        "This file did not reach cloud storage, so no one else could download it. Try again.",
      );
    }

    const id = await ctx.db.insert("communityFiles", {
      ownerId: userId,
      ownerTag: user.tag ?? "anonymous",
      kind: "file",
      title: t,
      description: args.description?.trim().slice(0, DESC_MAX) || undefined,
      fileName: args.fileName.slice(0, 180),
      mime: args.mime.slice(0, 120) || "application/octet-stream",
      size: Math.round(args.size),
      storageKey: args.storageKey.slice(0, 200),
      storageId: args.storageId,
      payload: args.payload,
      downloadable: !!args.payload || !!args.storageId,
      purgeAt: Date.now() + FILE_TTL_MS,
      purged: false,
      downloads: 0,
      createdAt: Date.now(),
    });

    // Cross-device guarantee: community uploads are shared files by design
    // ("every device can download it now"), so the storage object gets its
    // `files` registry row at registration time. Without this row the
    // authenticated download path dead-ends for every non-owner — exactly the
    // "fetched on another account, file missing" bug.
    if (args.storageId) {
      await registerStoredFile(ctx, args.storageId, userId);
    }

    return id;
  },
});

/** Bump download counter (fire-and-forget). */
export const recordDownload = mutation({
  args: { id: v.id("communityFiles") },
  handler: async (ctx, { id }) => {
    const row = await ctx.db.get(id);
    if (!row) return;
    await ctx.db.patch(id, { downloads: row.downloads + 1 });
  },
});

/** Author (or owner) can remove a post. */
export const remove = mutation({
  args: { id: v.id("communityFiles") },
  handler: async (ctx, { id }) => {
    const { user } = await requireUser(ctx);
    const row = await ctx.db.get(id);
    if (!row) return;
    if (row.ownerTag !== user.tag && !isOwnerTag(user.tag)) {
      throw new Error("Not your post");
    }
    await ctx.db.delete(id);
  },
});

/**
 * Expiry sweep. Marks everything past its TTL as purged so it disappears from
 * the wall immediately, and drops the inlined payload. Returns the local
 * storage keys so the client can free the IndexedDB bytes in the same pass.
 */
async function sweepExpired(db: DatabaseWriter): Promise<string[]> {
  const now = Date.now();
  const stale = await db
    .query("communityFiles")
    .withIndex("by_purge", (q) => q.lte("purgeAt", now))
    .collect();
  const keys: string[] = [];
  for (const row of stale) {
    if (!row.purged || row.payload) {
      await db.patch(row._id, { purged: true, payload: undefined });
    }
    if (row.storageKey) keys.push(row.storageKey);
  }
  return keys;
}

/** Client-triggered sweep (also runs on page load). */
export const purgeExpired = mutation({
  args: {},
  handler: async (ctx) => await sweepExpired(ctx.db),
});

/** Cron-triggered sweep. */
export const runPurge = internalMutation({
  args: {},
  handler: async (ctx) => await sweepExpired(ctx.db),
});