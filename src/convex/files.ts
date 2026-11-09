import { getAuthUserId } from "@convex-dev/auth/server";
import { ConvexError, v } from "convex/values";
import type { Id } from "./_generated/dataModel";
import type { ActionCtx, MutationCtx, QueryCtx } from "./_generated/server";
import { action, internalMutation, mutation, query } from "./_generated/server";
import { internal } from "./_generated/api";
import { resolveUserByTag } from "./util";
import { isOwnerTag } from "./util";

/**
 * Universal cross-device storage (Convex Storage) — access-controlled.
 *
 * Every uploaded file's compressed bytes are mirrored to Convex Storage. The
 * client uploads to the URL returned by `generateUploadUrl`, keeps the
 * resulting `storageId`, and embeds it on the drop/message. Any other device
 * downloads the bytes through `download` (owner-owned files) or, for public
 * guest drops that are *supposed* to be public, through the public storage URL
 * (see `downloadGuestDrop` in `src/lib/drops.ts`).
 *
 * Authentication model
 * -------------------
 * Convex Storage's `getUrl()` returns a bearer link: anyone with that URL can
 * fetch the bytes, with no app-level check at the platform level. That is the
 * real security boundary, and treating `getUrl` as an auth mechanism would be
 * wrong.
 *
 * So instead of handing out storage URLs for owned files, `download` is the
 * owner-authenticated path:
 *   - Requires a signed-in session.
 *   - Looks up the `files` registry row for the storageId.
 *   - Confirms the caller is the row's owner.
 *   - Returns the storage URL only when all of the above pass.
 *
 * Guest drops are deliberately public (anonymous cross-device delivery), so
 * they keep the public storage URL path in `downloadGuestDrop`. That is a
 * feature, not a bug. The owner-owned dashboard/download flows use `download`.
 *
 * Upload provenance
 * ----------------
 * `generateUploadUrl` now requires either a session or a `toTag` that resolves
 * to a real recipient (the session-less guest drop surface). Every uploaded
 * object is registered in the `files` table via `registerStoredFile` (called
 * from `sanitizeAttachment`), so the `download` ownership check has something
 * concrete to verify.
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

/**
 * Authenticated download for owner-owned files.
 *
 * The caller must be signed in AND own the `files` registry row for this
 * storageId. When the check passes, the action returns the Convex Storage
 * public URL so the client can fetch the bytes. The URL is still technically a
 * bearer link once returned, but it is minted only after the ownership check,
 * and the caller already holds the session that authorized it — so leaking the
 * URL to a third party would require the owner to explicitly pass it along.
 *
 * When the caller is not the owner, the action throws a readable error instead
 * of returning anything.
 *
 * Convex Auth's `ActionCtx` does not expose `db`, so the ownership check
 * delegates to an internal mutation that runs against the real database.
 */
export const download = action({
  args: { storageId: v.id("_storage") },
  handler: async (ctx: ActionCtx, { storageId }) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) {
      throw new ConvexError("Sign in before downloading files.");
    }
    const info = await ctx.runMutation(internal.files.downloadCheck, { storageId });
    if (!info) {
      throw new ConvexError(
        "This file is not available for download from this app.",
      );
    }
    return await ctx.storage.getUrl(storageId);
  },
});

/** Internal: does this session own the `files` row for this storageId? */
export const downloadCheck = internalMutation({
  args: { storageId: v.id("_storage") },
  handler: async (ctx, { storageId }) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) return null;
    const row = await ctx.db
      .query("files")
      .withIndex("by_storage", (q) => q.eq("storageId", storageId))
      .first();
    if (!row) return null;
    if (row.ownerId !== userId) {
      // Dungeon Master override: the master may download any registered file.
      const me = await ctx.db.get(userId);
      if (!me || !isOwnerTag(me.tag)) {
        // Community shares are shared files by design — registered with a
        // communityFiles row and a 24h TTL, downloadable by every member of
        // the wall ("every device can download it now"). A storage id that
        // no community doc points at stays owner-private.
        const shared = await ctx.db
          .query("communityFiles")
          .withIndex("by_storage", (q) => q.eq("storageId", storageId))
          .first();
        if (!shared || shared.purged || shared.downloadable === false) return null;
      }
    }
    return { ok: true };
  },
});
