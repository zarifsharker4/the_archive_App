import { v } from "convex/values";
import { mutation, query } from "./_generated/server";
import type { Doc } from "./_generated/dataModel";
import { isOwnerEmail, isOwnerTag, requireUser } from "./util";
import { isOwnerHandle } from "../lib/entitlements";

/**
 * App logo (Master Controls → Logo).
 *
 * One row keyed `app.logo` points at the uploaded image in Convex file storage.
 * The read is public on purpose: the landing page and the sign-in card paint
 * the mark before anyone authenticates. Only a Dungeon Master can write, and
 * claiming the Master email alone is not enough — the caller must hold a
 * signed-in account that the master gate already recognises.
 */

const LOGO_KEY = "app.logo";

/** Convex accepts up to 5 MB per file; the app caps the logo well below that. */
export const MAX_LOGO_BYTES = 4 * 1024 * 1024;

export interface AppLogoDoc {
  /** Public storage URL, or `null` when the bundled default is in use. */
  url: string | null;
  updatedAt: number | null;
  updatedBy: string | null;
  fileName: string | null;
}

function assertMaster(user: Doc<"users">): void {
  const master =
    isOwnerTag(user.tag) ||
    (user.email ? isOwnerEmail(user.email) : false) ||
    isOwnerHandle(user.tag);
  if (!master) throw new Error("Dungeon Master privileges required");
}

/**
 * Public read: the current logo. Anonymous-safe, because the splash, landing
 * page and sign-in card render before any session exists.
 */
export const getLogo = query({
  args: {},
  handler: async (ctx): Promise<AppLogoDoc> => {
    const row = await ctx.db
      .query("branding")
      .withIndex("by_key", (q) => q.eq("key", LOGO_KEY))
      .first();
    if (!row?.storageId) {
      return { url: null, updatedAt: null, updatedBy: null, fileName: null };
    }
    return {
      url: await ctx.storage.getUrl(row.storageId),
      updatedAt: row.updatedAt ?? null,
      updatedBy: row.updatedBy ?? null,
      fileName: row.fileName ?? null,
    };
  },
});

/**
 * Master-only: a one-shot upload URL. The browser POSTs the picked file
 * straight to storage; the mutation below is what publishes it, so an upload
 * nobody claims never becomes the app logo.
 */
export const generateLogoUploadUrl = mutation({
  args: {},
  handler: async (ctx) => {
    const { user } = await requireUser(ctx);
    assertMaster(user);
    return await ctx.storage.generateUploadUrl();
  },
});

/**
 * Master-only: point the app at a freshly uploaded file. Validated server-side
 * (image type, size) because the browser's checks are advisory, and the
 * previous blob is deleted so retries cannot pile up storage.
 */
export const setLogo = mutation({
  args: {
    storageId: v.id("_storage"),
    fileName: v.optional(v.string()),
    contentType: v.optional(v.string()),
  },
  handler: async (ctx, { storageId, fileName, contentType }) => {
    const { user } = await requireUser(ctx);
    assertMaster(user);

    const blob = await ctx.db.system.get(storageId);
    if (!blob) throw new Error("That upload did not finish. Pick the file and try again.");

    const type = (blob.contentType ?? contentType ?? "").toLowerCase();
    if (!type.startsWith("image/")) {
      throw new Error("That file is not an image. Use a PNG, JPG, WebP or SVG.");
    }
    if (blob.size > MAX_LOGO_BYTES) {
      await ctx.storage.delete(storageId);
      throw new Error("That image is too large. Keep the logo under 4 MB.");
    }

    const previous = await ctx.db
      .query("branding")
      .withIndex("by_key", (q) => q.eq("key", LOGO_KEY))
      .first();

    const patch = {
      storageId,
      fileName: (fileName ?? "logo").slice(0, 120),
      contentType: type,
      updatedAt: Date.now(),
      updatedBy: user.tag ?? user.email ?? undefined,
    };

    if (previous) {
      await ctx.db.patch(previous._id, patch);
      if (previous.storageId && previous.storageId !== storageId) {
        await ctx.storage.delete(previous.storageId);
      }
    } else {
      await ctx.db.insert("branding", { key: LOGO_KEY, ...patch });
    }

    return { ok: true as const, url: await ctx.storage.getUrl(storageId) };
  },
});

/** Master-only: drop the upload and fall back to the bundled mark. */
export const resetLogo = mutation({
  args: {},
  handler: async (ctx) => {
    const { user } = await requireUser(ctx);
    assertMaster(user);

    const row = await ctx.db
      .query("branding")
      .withIndex("by_key", (q) => q.eq("key", LOGO_KEY))
      .first();
    if (row?.storageId) await ctx.storage.delete(row.storageId);
    if (row) await ctx.db.delete(row._id);

    return { ok: true as const };
  },
});
