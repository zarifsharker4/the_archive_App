import { v } from "convex/values";
import { mutation, query } from "./_generated/server";

/**
 * Universal cross-device storage (Convex Storage).
 *
 * Every uploaded file's compressed bytes are mirrored to Convex Storage
 * instead of being held only on the uploader's device. The client uploads to
 * the URL returned by `generateUploadUrl`, keeps the resulting `storageId`,
 * and embeds it on the drop/message. Any other device (including signed-out
 * guests) resolves the bytes with `getUrl` and downloads them directly.
 *
 * Deliberately PUBLIC: there is no auth/ownership check on upload or read, so
 * guest uploads (Guest PIN 5555 / anonymous) and guest downloads both work.
 */

/** Mint a one-shot upload URL. Public so guests can upload too. */
export const generateUploadUrl = mutation({
  args: {},
  handler: async (ctx) => {
    return await ctx.storage.generateUploadUrl();
  },
});

/** Resolve the public download URL for a stored file. Returns null if gone. */
export const getUrl = query({
  args: { storageId: v.id("_storage") },
  handler: async (ctx, { storageId }) => {
    return await ctx.storage.getUrl(storageId);
  },
});

/** Batch resolve download URLs (feed / grid hydration). */
export const getUrls = query({
  args: { storageIds: v.array(v.id("_storage")) },
  handler: async (ctx, { storageIds }) => {
    return await Promise.all(
      storageIds.map((id) => ctx.storage.getUrl(id)),
    );
  },
});
