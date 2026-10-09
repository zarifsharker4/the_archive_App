import { getAuthUserId } from "@convex-dev/auth/server";
import { ConvexError, v } from "convex/values";
import type { Id } from "./_generated/dataModel";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import { mutation, query } from "./_generated/server";
import { resolveUserByTag } from "./util";

/**
 * Universal cross-device storage (Convex Storage) — access-controlled.
 *
 * Every uploaded file's compressed bytes are mirrored to Convex Storage. The
 * client uploads to the URL returned by `generateUploadUrl`, keeps the
 * resulting `storageId`, and embeds it on the drop/message. Any other device
 * resolves the bytes with `getUrl`.
 *
 * What changed, and why
 * ---------------------
 * Both functions used to be fully open:
 *
 *   - `generateUploadUrl` minted a write URL for *any* caller, including a
 *     script with no session at all, with no cap and no provenance — an open
 *     write endpoint on the owner's storage quota.
 *   - `getUrl` / `getUrls` resolved *any* storage id for *anyone*. Someone
 *     holding (or guessing, or harvesting) a storage id could pull the object
 *     with no session and no relationship to it.
 *
 * Now every object that enters the app through an upload is recorded in the
 * `files` table (see `registerStoredFile`, called server-side from
 * `sanitizeAttachment`), and:
 *
 *   - Uploads need a session, or — for the no-account guest drop flows — a
 *     `toTag` that resolves to a real recipient, so intent is proven before a
 *     write URL exists.
 *   - Reads must reference a registered object. An unknown storage id is only
 *     resolvable by a signed-in member, never by an anonymous visitor.
 *
 * Honest limitation, stated rather than implied
 * --------------------------------------------
 * This gates the *application* surface. Convex Storage HTTP URLs
 * (`/api/storage/<id>`) are unauthenticated at the platform level, so a byte
 * URL that has already been handed out stays fetchable. Per-file ACLs over the
 * bytes themselves would require serving them through an authenticated query
 * instead of a storage URL — a deliberate, larger change, because it would end
 * cross-device guest downloads. This module does not pretend to do that.
 */

/** Record a storage object that entered the app through an upload. */
export async function registerStoredFile(
  ctx: MutationCtx,
  storageId: Id<"_storage">,
  ownerId: Id<"users"> | undefined,
): Promise<void> {
  const existing = await ctx.db
    .query("files")
    .withIndex("by_storage", (q) => q.eq("storageId", storageId))
    .first();
  if (existing) {
    // First owner wins: an anonymous guest re-send must not overwrite the
    // account that genuinely uploaded the object, and a later authenticated
    // re-send fills in a missing owner rather than replacing one.
    if (!existing.ownerId && ownerId) {
      await ctx.db.patch(existing._id, { ownerId });
    }
    return;
  }
  await ctx.db.insert("files", {
    storageId,
    ownerId,
    createdAt: Date.now(),
  });
}

/** May this caller resolve the given storage object? */
async function mayResolve(
  ctx: QueryCtx | MutationCtx,
  storageId: Id<"_storage">,
): Promise<boolean> {
  const row = await ctx.db
    .query("files")
    .withIndex("by_storage", (q) => q.eq("storageId", storageId))
    .first();
  if (row) return true;
  // Grandfathered object: uploaded before the registry existed, so nothing can
  // attest to its provenance. A signed-in member may still resolve it (their
  // dashboard legitimately shows legacy drops); an anonymous visitor holding
  // nothing but a pasted storage id may not.
  return (await getAuthUserId(ctx)) !== null;
}

/**
 * Mint a one-shot upload URL.
 *
 * A signed-in session (anonymous `@guest` sessions included) is sufficient.
 * With no session — the `/ghost/:tag` page and the landing-page guest drop,
 * which are deliberately account-free — the caller must name the account that
 * will receive the file. That keeps genuine anonymous drops working while an
 * unauthenticated script can no longer mint write URLs in a loop.
 */
export const generateUploadUrl = mutation({
  args: {
    /** Recipient of the file, required only for a session-less guest drop. */
    toTag: v.optional(v.string()),
  },
  handler: async (ctx, { toTag }) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) {
      const target = toTag ? await resolveUserByTag(ctx.db, toTag) : null;
      if (!target) {
        throw new ConvexError(
          "Sign in — or enter the @tag you are dropping to — before uploading a file.",
        );
      }
    }
    return await ctx.storage.generateUploadUrl();
  },
});

/** Resolve the download URL for a registered file. Null when not allowed. */
export const getUrl = query({
  args: { storageId: v.id("_storage") },
  handler: async (ctx, { storageId }) => {
    if (!(await mayResolve(ctx, storageId))) return null;
    return await ctx.storage.getUrl(storageId);
  },
});

/** Batch resolve download URLs (feed / grid hydration); disallowed ids → null. */
export const getUrls = query({
  args: { storageIds: v.array(v.id("_storage")) },
  handler: async (ctx, { storageIds }) => {
    return await Promise.all(
      storageIds.map(async (id) => ((await mayResolve(ctx, id)) ? ctx.storage.getUrl(id) : null)),
    );
  },
});
