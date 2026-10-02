import { v } from "convex/values";
import { DatabaseWriter } from "./_generated/server";
import { internalMutation, mutation, query } from "./_generated/server";
import { requireUser } from "./util";

const TITLE_MAX = 140;
const DESC_MAX = 1000;
const FILE_TTL_MS = 24 * 60 * 60 * 1000;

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
        storagePath: r.storagePath ?? null,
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
 * Register a file that was just uploaded to Firebase Cloud Storage.
 * Hard 24h TTL: purgeAt is computed server-side and cannot be extended.
 */
export const registerFile = mutation({
  args: {
    title: v.string(),
    description: v.optional(v.string()),
    fileName: v.string(),
    mime: v.string(),
    size: v.number(),
    storagePath: v.string(),
  },
  handler: async (ctx, args) => {
    const { userId, user } = await requireUser(ctx);
    const t = args.title.trim();
    if (t.length < 3) throw new Error("Give your file a title (3+ chars)");
    if (t.length > TITLE_MAX) throw new Error(`Title must be under ${TITLE_MAX} chars`);
    if (args.size <= 0) throw new Error("Empty file");
    const id = await ctx.db.insert("communityFiles", {
      ownerId: userId,
      ownerTag: user.tag ?? "anonymous",
      kind: "file",
      title: t,
      description: args.description?.trim().slice(0, DESC_MAX) || undefined,
      fileName: args.fileName.slice(0, 180),
      mime: args.mime.slice(0, 120) || "application/octet-stream",
      size: Math.round(args.size),
      storagePath: args.storagePath,
      purgeAt: Date.now() + FILE_TTL_MS,
      purged: false,
      downloads: 0,
      createdAt: Date.now(),
    });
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
    if (row.ownerTag !== user.tag && user.tag !== "@Zarif_Sarker") {
      throw new Error("Not your post");
    }
    await ctx.db.delete(id);
  },
});

/**
 * Expiry sweep. Marks everything past its TTL as purged so it disappears from
 * the wall immediately. Returns the storage paths so the client can delete the
 * blobs from Firebase in the same pass.
 */
async function sweepExpired(db: DatabaseWriter): Promise<string[]> {
  const now = Date.now();
  const stale = await db
    .query("communityFiles")
    .withIndex("by_purge", (q) => q.lte("purgeAt", now))
    .collect();
  const paths: string[] = [];
  for (const row of stale) {
    if (!row.purged) await db.patch(row._id, { purged: true });
    if (row.storagePath) paths.push(row.storagePath);
  }
  return paths;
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