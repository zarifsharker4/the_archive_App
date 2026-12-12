import { v } from "convex/values";
import { mutation, query, type MutationCtx } from "./_generated/server";
import type { Id } from "./_generated/dataModel";
import { isOwnerTag, requireUser } from "./util";

/**
 * HAWKINS ARCHIVE — the shared book library.
 *
 * Anyone signed in can publish a book; every signed-in account can read the
 * catalogue. The 5-coin daily reading pass is a client-side economy gate
 * (`src/lib/economy.ts`), so this module never charges anything and never
 * stores a payment: it only serves metadata and the file URL.
 *
 * Uploads are validated from Convex's own storage metadata (MIME + size), not
 * from the client's claim, and a book can be removed by its uploader or the
 * Dungeon Master. Removing a book deletes its blob too.
 */

/** Largest accepted book: 50 MB, comfortably above a normal PDF or EPUB. */
const MAX_BYTES = 50 * 1024 * 1024;

/** Accepted book formats. Anything else is refused with a readable reason. */
const BOOK_MIME_RE =
  /^(application\/(pdf|epub\+zip|x-mobipocket-ebook)|text\/(plain|markdown)|application\/octet-stream)$/i;

const MAX_TITLE = 120;
const MAX_AUTHOR = 80;
const MAX_DESCRIPTION = 400;

export interface BookRow {
  id: Id<"books">;
  title: string;
  author: string;
  description: string | null;
  fileName: string;
  mime: string;
  bytes: number;
  uploadedByTag: string;
  createdAt: number;
  url: string | null;
  /** True when the caller published it (or is the Dungeon Master). */
  canRemove: boolean;
}

export const list = query({
  args: {},
  handler: async (ctx): Promise<BookRow[]> => {
    const { user } = await requireUser(ctx);
    const rows = await ctx.db
      .query("books")
      .withIndex("by_createdAt")
      .order("desc")
      .take(200);

    const out: BookRow[] = [];
    for (const row of rows) {
      const url = await ctx.storage.getUrl(row.storageId);
      out.push({
        id: row._id,
        title: row.title,
        author: row.author,
        description: row.description ?? null,
        fileName: row.fileName,
        mime: row.mime,
        bytes: row.bytes,
        uploadedByTag: row.uploadedByTag,
        createdAt: row.createdAt,
        url,
        canRemove: row.uploadedById === user._id || isOwnerTag(user.tag),
      });
    }
    return out;
  },
});

/** Upload target. Signed-in accounts only. */
export const uploadUrl = mutation({
  args: {},
  handler: async (ctx) => {
    await requireUser(ctx);
    return await ctx.storage.generateUploadUrl();
  },
});

async function acceptBook(
  ctx: MutationCtx,
  storageId: Id<"_storage">,
): Promise<{ mime: string; bytes: number }> {
  const meta = await ctx.db.system.get(storageId);
  if (!meta) throw new Error("That upload was not found — try again.");
  if (meta.size <= 0) throw new Error("That file is empty.");
  if (meta.size > MAX_BYTES) {
    throw new Error("That book is larger than the 50 MB limit.");
  }
  if (!BOOK_MIME_RE.test(meta.contentType ?? "")) {
    throw new Error(
      "Unsupported book type. Upload a PDF, EPUB, TXT or Markdown file.",
    );
  }
  return {
    mime: meta.contentType ?? "application/pdf",
    bytes: meta.size,
  };
}

/** Publish an uploaded blob as a book everyone can read. */
export const publish = mutation({
  args: {
    storageId: v.id("_storage"),
    title: v.string(),
    author: v.string(),
    description: v.optional(v.string()),
    fileName: v.string(),
  },
  handler: async (ctx, { storageId, title, author, description, fileName }) => {
    const { userId, user } = await requireUser(ctx);
    if (!user.tag) throw new Error("Sign in with a @tag before publishing.");

    const cleanTitle = title.trim().slice(0, MAX_TITLE);
    if (!cleanTitle) throw new Error("Give the book a title.");

    const meta = await acceptBook(ctx, storageId);
    const cleanName =
      fileName.trim().replace(/[\\/]+/g, " ").slice(0, 140) || "book.pdf";

    const id = await ctx.db.insert("books", {
      storageId,
      title: cleanTitle,
      author: author.trim().slice(0, MAX_AUTHOR) || "Unknown",
      description: description?.trim().slice(0, MAX_DESCRIPTION) || undefined,
      fileName: cleanName,
      mime: meta.mime,
      bytes: meta.bytes,
      uploadedById: userId,
      uploadedByTag: user.tag,
      createdAt: Date.now(),
    });

    return { id };
  },
});

/** Remove a book and its bytes. Uploader or Dungeon Master only. */
export const remove = mutation({
  args: { id: v.id("books") },
  handler: async (ctx, { id }) => {
    const { userId, user } = await requireUser(ctx);
    const row = await ctx.db.get(id);
    if (!row) return { removed: false };
    if (row.uploadedById !== userId && !isOwnerTag(user.tag)) {
      throw new Error("Only the uploader or the Dungeon Master can remove a book.");
    }
    await ctx.storage.delete(row.storageId);
    await ctx.db.delete(id);
    return { removed: true };
  },
});
