import { getAuthUserId } from "@convex-dev/auth/server";
import { ConvexError, v } from "convex/values";
import { makeFunctionReference } from "convex/server";
import { Doc } from "./_generated/dataModel";
import { mutation, query, type MutationCtx } from "./_generated/server";
import {
  MAX_PAYLOAD_B64,
  MAX_THUMB_B64,
} from "./posts.constants";
import { registerStoredFile } from "./files";
import { isOwner } from "./referrals";
import {
  PIN_HASH_RE,
  isOwnerTag,
  pinHashMatches,
  requireUser,
  resolveUserByTag,
} from "./util";

export type FeedPost = Doc<"posts"> & { mine: boolean };

/**
 * Public cross-device download resolution for a drop.
 *
 * The client can no longer assemble a working storage URL from a bare
 * storage id: the deployment rejects the old `…/api/storage/<id>` path with
 * `InvalidStoragePath` and only URLs minted by `ctx.storage.getUrl` serve
 * bytes. This is that mint, for content that is already readable by any
 * signed-out viewer of the feed (guest-hardened cross-device download).
 *
 * Deliberately closed off: PIN-locked and device-only drops resolve through
 * the authenticated owner paths instead, so their bytes stay gated. A post
 * with no storage mirror also answers `null` and the caller falls back to
 * the inline relay payload.
 */
export const publicDropUrl = query({
  args: { postId: v.id("posts") },
  handler: async (ctx, { postId }): Promise<string | null> => {
    const post = await ctx.db.get(postId);
    if (!post || !post.storageId) return null;
    if (post.pinHash || post.onDeviceOnly) return null;
    return await ctx.storage.getUrl(post.storageId);
  },
});

/**
 * Canonicalise the free-form tag list attached to a drop.
 *
 * Lowercased, `#`-stripped, deduped and capped so one entry can never fan out
 * into a dozen near-duplicates that break one-tap filtering. Returns undefined
 * when nothing usable remains, keeping the field absent for untagged drops.
 */
function normalizeTags(tags?: string[]): string[] | undefined {
  if (!tags || tags.length === 0) return undefined;
  const cleaned = Array.from(
    new Set(
      tags
        .map((t) => t.trim().toLowerCase().replace(/^#+/, ""))
        .filter((t) => /^[a-z0-9_-]{1,24}$/.test(t)),
    ),
  ).slice(0, 12);
  return cleaned.length ? cleaned : undefined;
}

/**
 * Snapshot the current state of a drop into `postVersions` before mutating it.
 *
 * Called by every edit/rollback entry point so any revision can be restored.
 * The snapshot is a value copy — bytes are referenced (storageId/payload), not
 * duplicated — so history is cheap and cannot diverge from the stored file.
 */
async function snapshotVersion(
  ctx: Pick<MutationCtx, "db">,
  post: Doc<"posts">,
  reason: string,
) {
  const existing = await ctx.db
    .query("postVersions")
    .withIndex("by_post", (q) => q.eq("postId", post._id))
    .collect();
  const revision = existing.reduce((max, row) => Math.max(max, row.revision), 0) + 1;
  await ctx.db.insert("postVersions", {
    postId: post._id,
    ownerId: post.ownerId,
    revision,
    fileName: post.fileName,
    mime: post.mime,
    caption: post.caption,
    originalSize: post.originalSize,
    compressedSize: post.compressedSize,
    thumb: post.thumb,
    storageId: post.storageId,
    payload: post.payload,
    pinHash: post.pinHash,
    reserved: post.reserved,
    tags: post.tags,
    onDeviceOnly: post.onDeviceOnly,
    reason,
    createdAt: Date.now(),
  });
}

/**
 * The Web Push fan-out action lives in `pushNode.ts`, which carries the
 * `"use node"` directive (web-push needs Node's crypto + http stack). Node
 * modules are excluded from the generated `api.d.ts`, so it is referenced by
 * name rather than through `internal.*`.
 */
const NOTIFY_FOLLOWERS = makeFunctionReference<"action", {
  ownerTag: string;
  fileName: string;
  postId: string;
}>("pushNode.js:notifyFollowersOfDrop");

/**
 * Pure text post — The Feed is no longer uploads-only.
 *
 * A text post stores its body in `text`, carries no bytes, and is rendered as
 * a normal card. Tags and the Personal Reserve work exactly as they do for
 * file drops.
 */
export const createTextPost = mutation({
  args: {
    text: v.string(),
    caption: v.optional(v.string()),
    reserved: v.boolean(),
    tags: v.optional(v.array(v.string())),
  },
  handler: async (ctx, args) => {
    const { userId, user } = await requireUser(ctx);
    if (!user.tag) throw new ConvexError("Claim your @tag first — pick a @tag, then post again.");
    const body = args.text.trim();
    if (!body) throw new Error("Write something before posting");
    if (body.length > 4000) throw new Error("Text posts are capped at 4,000 characters");

    const bytes = new TextEncoder().encode(body).byteLength;
    const postId = await ctx.db.insert("posts", {
      ownerId: userId,
      ownerTag: user.tag,
      fileName: "Text post",
      mime: "text/plain",
      caption: args.caption?.trim() || undefined,
      text: body,
      originalSize: bytes,
      compressedSize: bytes,
      reserved: args.reserved,
      tags: normalizeTags(args.tags),
      onDeviceOnly: false,
      createdAt: Date.now(),
    });

    if (!args.reserved) {
      try {
        await ctx.scheduler.runAfter(0, NOTIFY_FOLLOWERS, {
          ownerTag: user.tag,
          fileName: "a text post",
          postId,
        });
      } catch {
        // Push is best-effort.
      }
    }
    return postId;
  },
});

export const createDrop = mutation({
  args: {
    fileName: v.string(),
    mime: v.string(),
    caption: v.optional(v.string()),
    originalSize: v.number(),
    compressedSize: v.number(),
    thumb: v.optional(v.string()),
    payload: v.optional(v.string()),
    // Convex Storage id — when present the file is downloadable from any
    // device (universal cross-device access); see `files.ts`.
    storageId: v.optional(v.id("_storage")),
    pinHash: v.optional(v.string()),
    reserved: v.boolean(),
    tags: v.optional(v.array(v.string())),
    onDeviceOnly: v.boolean(),
  },
  handler: async (ctx, args) => {
    const { userId, user } = await requireUser(ctx);
    if (!user.tag) throw new ConvexError("Claim your @tag first — pick a @tag, then post again.");

    if (args.payload && args.payload.length > MAX_PAYLOAD_B64) {
      throw new Error("Payload exceeds relay cap");
    }
    if (args.thumb && args.thumb.length > MAX_THUMB_B64) {
      throw new Error("Thumbnail too large");
    }
    if (args.pinHash && !PIN_HASH_RE.test(args.pinHash)) {
      throw new Error("Invalid PIN hash");
    }

    const postId = await ctx.db.insert("posts", {
      ownerId: userId,
      ownerTag: user.tag,
      fileName: args.fileName,
      mime: args.mime,
      caption: args.caption,
      originalSize: args.originalSize,
      compressedSize: args.compressedSize,
      thumb: args.thumb,
      payload: args.payload,
      storageId: args.storageId,
      pinHash: args.pinHash,
      reserved: args.reserved,
      tags: normalizeTags(args.tags),
      onDeviceOnly: args.onDeviceOnly,
      createdAt: Date.now(),
    });

    // Cross-device minting guarantee: feed drops register their storage
    // object in the `files` registry at creation time, exactly like the message
    // attachment path. Without this row, `files:getUrl` mints a URL for the
    // owner only and every OTHER device dead-ends on the cloud copy — the
    // "never mirrored to cloud storage" failure on a freshly published drop.
    if (args.storageId) {
      await registerStoredFile(ctx, args.storageId, userId);
    }

    // Section 6: push a notification to every follower of this account. Only
    // public drops are announced — reserved/PIN-locked vault items stay silent.
    if (!args.reserved) {
      try {
        await ctx.scheduler.runAfter(0, NOTIFY_FOLLOWERS, {
          ownerTag: user.tag!,
          fileName: args.fileName,
          postId,
        });
      } catch {
        // Push is best-effort; a scheduler failure must not fail the drop.
      }
    }

    return postId;
  },
});

/** Single drop for the push-notification deep link (/dashboard/drop/:id).
 * Public read: published drops are open to every account, guest, and
 * cross-account visitor. Ownership is still annotated for the UI. */
export const getByIdPublic = query({
  args: { id: v.id("posts") },
  handler: async (ctx, { id }) => {
    const post = await ctx.db.get(id);
    if (!post) return null;
    if (post.reserved || post.deletedAt) return null;

    return { ...post, mine: false };
  },
});

/** Single drop for the push-notification deep link (/dashboard/drop/:id). */
export const getById = query({
  args: { id: v.id("posts") },
  handler: async (ctx, { id }) => {
    const { userId } = await requireUser(ctx);
    const post = await ctx.db.get(id);
    if (!post) return null;
    // A tranished drop is only reachable from the Recycle Bin, never by id.
    if (post.deletedAt) return null;

    // Respect the same block matrix the feed uses.
    const owner = await ctx.db.get(post.ownerId);
    if (!owner) return null;
    const blocks = await Promise.all([
      ctx.db
        .query("blocks")
        .withIndex("by_blocker", (q) => q.eq("blockerId", userId))
        .filter((q) => q.eq(q.field("blockedId"), post.ownerId))
        .first(),
      ctx.db
        .query("blocks")
        .withIndex("by_blocker", (q) => q.eq("blockerId", post.ownerId))
        .filter((q) => q.eq(q.field("blockedId"), userId))
        .first(),
    ]);
    if (blocks[0] || blocks[1]) return null;
    // A reserved drop is only reachable by its owner.
    if (post.reserved && post.ownerId !== userId) return null;

    return { ...post, mine: post.ownerId === userId };
  },
});

export const listFeed = query({
  args: {},
  handler: async (ctx) => {
    // Public feed: every published drop is visible to all accounts and guests.
    // Block lists are intentionally not enforced on public read paths here, so
    // that publishing a drop to The Grid is genuinely public.
    // Own drops are marked `mine` so the owner can delete them from the feed;
    // signed-out viewers simply get `mine: false`.
    let userId: Doc<"users">["_id"] | null = null;
    try {
      userId = await getAuthUserId(ctx);
    } catch {
      userId = null;
    }
    const rows = await ctx.db
      .query("posts")
      .withIndex("by_created", (q) => q.gt("createdAt", 0))
      .order("desc")
      .take(150);

    return rows
      .filter((p) => !p.reserved && !p.deletedAt)
      .slice(0, 60)
      .map((p) => ({ ...p, mine: !!userId && p.ownerId === userId }));
  },
});

export const listByTag = query({
  args: { tag: v.string() },
  handler: async (ctx, { tag }) => {
    // Public profile drops: any visitor can read published drops for a tag.
    const target = await resolveUserByTag(ctx.db, tag);
    if (!target) return [];

    const rows = await ctx.db
      .query("posts")
      .withIndex("by_tag", (q) => q.eq("ownerTag", tag))
      .filter((q) => q.eq(q.field("reserved"), false))
      .collect();

    return rows
      .filter((p) => !p.deletedAt)
      .sort((a, b) => b.createdAt - a.createdAt)
      .map((p) => ({ ...p, mine: false }));
  },
});

// Everything owned by the current user, including reserved drops (Reserve view).
export const listMyDrops = query({
  args: {},
  handler: async (ctx) => {
    const { userId } = await requireUser(ctx);
    const rows = await ctx.db
      .query("posts")
      .withIndex("by_owner", (q) => q.eq("ownerId", userId))
      .order("desc")
      .collect();
    // The Recycle Bin keeps trashed drops out of every live surface.
    return rows
      .filter((p) => !p.deletedAt)
      .map((p) => ({ ...p, mine: true }));
  },
});

export const verifyPin = mutation({
  args: { postId: v.id("posts"), pin: v.string() },
  handler: async (ctx, { postId, pin }) => {
    await requireUser(ctx);
    const post = await ctx.db.get(postId);
    if (!post) throw new Error("Drop not found");
    if (!post.pinHash) return true;
    return pinHashMatches(post.pinHash, pin);
  },
});

export const verifyMessagePin = mutation({
  args: { messageId: v.id("messages"), pin: v.string() },
  handler: async (ctx, { messageId, pin }) => {
    await requireUser(ctx);
    const message = await ctx.db.get(messageId);
    if (!message) throw new Error("Message not found");
    const pinHash = message.attachment?.pinHash;
    if (!pinHash) return true;
    return pinHashMatches(pinHash, pin);
  },
});

/**
 * Soft delete — move a drop to the Recycle Bin instead of destroying it.
 *
 * The row, its versions and its bytes all survive, so an accidental delete is
 * fully recoverable (`restoreDrop`). Only `purgeDrop` or a Master purge
 * physically removes anything.
 */
export const deleteDrop = mutation({
  args: { postId: v.id("posts") },
  handler: async (ctx, { postId }) => {
    const { userId } = await requireUser(ctx);
    const post = await ctx.db.get(postId);
    if (!post) return { trashed: false, deletedAt: null as number | null };
    if (post.ownerId !== userId) throw new Error("Not your drop");
    if (post.deletedAt) return { trashed: true, deletedAt: post.deletedAt };
    const deletedAt = Date.now();
    await ctx.db.patch(postId, { deletedAt });
    return { trashed: true, deletedAt };
  },
});

/**
 * The Trash & Quarantine bin — Dungeon Master only.
 *
 * This used to hand every signed-in member their own Recycle Bin. Trash &
 * Quarantine is an administrative surface (it is the place where quarantined
 * accounts' drops are recovered), so it is now gated on the Master tag and
 * returns an empty list for everyone else. Nothing is destroyed by that: a
 * member's deleted drop keeps `deletedAt` and stays recoverable by the owner
 * (`restoreDrop` accepts the owner for any row), it is simply not exposed in a
 * regular or co-owner account any more.
 */
export const listTrash = query({
  args: {},
  handler: async (ctx) => {
    const { user } = await requireUser(ctx);
    if (!isOwnerTag(user.tag)) return [];
    const rows = await ctx.db.query("posts").order("desc").take(500);
    return rows
      .filter((p) => !!p.deletedAt)
      .map((p) => ({ ...p, mine: p.ownerId === user._id }));
  },
});

/** Recover a drop from the Recycle Bin, restoring it to wherever it lived. */
export const restoreDrop = mutation({
  args: { postId: v.id("posts") },
  handler: async (ctx, { postId }) => {
    const { userId, user } = await requireUser(ctx);
    const post = await ctx.db.get(postId);
    if (!post) throw new Error("Drop not found");
    if (post.ownerId !== userId && !isOwnerTag(user.tag)) {
      throw new Error("Not your drop");
    }
    await ctx.db.patch(postId, { deletedAt: undefined });
    return { restored: true };
  },
});

/** Permanently destroy a trashed drop and its version history. */
export const purgeDrop = mutation({
  args: { postId: v.id("posts") },
  handler: async (ctx, { postId }) => {
    const { userId, user } = await requireUser(ctx);
    const post = await ctx.db.get(postId);
    if (!post) return { purged: false };
    if (post.ownerId !== userId && !isOwnerTag(user.tag)) {
      throw new Error("Not your drop");
    }
    const versions = await ctx.db
      .query("postVersions")
      .withIndex("by_post", (q) => q.eq("postId", postId))
      .collect();
    for (const version of versions) await ctx.db.delete(version._id);
    await ctx.db.delete(postId);
    return { purged: true };
  },
});

// ── Metadata edits + version history (Module 2) ───────────────────────────

/**
 * Edit a drop's mutable metadata. The pre-edit state is snapshotted into the
 * version history first, so every edit can be rolled back.
 */
export const updateDrop = mutation({
  args: {
    postId: v.id("posts"),
    fileName: v.optional(v.string()),
    caption: v.optional(v.string()),
    tags: v.optional(v.array(v.string())),
    reserved: v.optional(v.boolean()),
  },
  handler: async (ctx, { postId, ...patch }) => {
    const { userId } = await requireUser(ctx);
    const post = await ctx.db.get(postId);
    if (!post) throw new Error("Drop not found");
    if (post.ownerId !== userId) throw new Error("Not your drop");

    const next: {
      fileName?: string;
      caption?: string;
      tags?: string[];
      reserved?: boolean;
    } = {};
    if (patch.fileName !== undefined) {
      const name = patch.fileName.trim();
      if (!name) throw new Error("File name cannot be empty");
      next.fileName = name.slice(0, 200);
    }
    if (patch.caption !== undefined) next.caption = patch.caption.slice(0, 1000);
    if (patch.tags !== undefined) next.tags = normalizeTags(patch.tags);
    if (patch.reserved !== undefined) next.reserved = patch.reserved;

    if (Object.keys(next).length === 0) return { updated: false, revision: null };

    await snapshotVersion(ctx, post, "edit");
    await ctx.db.patch(postId, next);
    return { updated: true, revision: null };
  },
});

/** Newest-first version history for one of the caller's drops. */
export const listVersions = query({
  args: { postId: v.id("posts") },
  handler: async (ctx, { postId }) => {
    const { userId } = await requireUser(ctx);
    const post = await ctx.db.get(postId);
    if (!post || post.ownerId !== userId) return [];
    const versions = await ctx.db
      .query("postVersions")
      .withIndex("by_post", (q) => q.eq("postId", postId))
      .collect();
    return versions.sort((a, b) => b.revision - a.revision);
  },
});

/**
 * Roll a drop back to an earlier revision. The current state is snapshotted
 * first, so a rollback is itself reversible — nothing is ever lost.
 */
export const rollbackVersion = mutation({
  args: { postId: v.id("posts"), versionId: v.id("postVersions") },
  handler: async (ctx, { postId, versionId }) => {
    const { userId } = await requireUser(ctx);
    const post = await ctx.db.get(postId);
    if (!post) throw new Error("Drop not found");
    if (post.ownerId !== userId) throw new Error("Not your drop");
    const version = await ctx.db.get(versionId);
    if (!version || version.postId !== postId) throw new Error("Version not found");

    await snapshotVersion(ctx, post, "pre-rollback");
    await ctx.db.patch(postId, {
      fileName: version.fileName,
      mime: version.mime,
      caption: version.caption,
      originalSize: version.originalSize,
      compressedSize: version.compressedSize,
      thumb: version.thumb,
      storageId: version.storageId,
      payload: version.payload,
      pinHash: version.pinHash,
      reserved: version.reserved,
      tags: version.tags,
      onDeviceOnly: version.onDeviceOnly,
    });
    return { rolledBack: true, revision: version.revision };
  },
});

export const setReserved = mutation({
  args: { postId: v.id("posts"), reserved: v.boolean() },
  handler: async (ctx, { postId, reserved }) => {
    const { userId } = await requireUser(ctx);
    const post = await ctx.db.get(postId);
    if (!post) throw new Error("Drop not found");
    if (post.ownerId !== userId) throw new Error("Not your drop");
    await ctx.db.patch(postId, { reserved });
  },
});

// ── Dungeon Master feed governance ──────────────────────────────────────────
// The Master can govern ANY drop in The Feed: delete it, lock or unlock it
// with a 4-digit PIN, or re-assign its privacy (public grid ↔ private
// reserve). `isOwner` is re-checked server-side in every entry point, so the
// client can never grant itself these rights.

/** Master-only: delete any drop, whoever dropped it. */
export const ownerDeleteDrop = mutation({
  args: { postId: v.id("posts") },
  handler: async (ctx, { postId }) => {
    const { user } = await requireUser(ctx);
    if (!isOwner(user)) throw new Error("Dungeon Master privileges required");
    const post = await ctx.db.get(postId);
    if (!post) return { deleted: false, ownerTag: null as string | null };
    const versions = await ctx.db
      .query("postVersions")
      .withIndex("by_post", (q) => q.eq("postId", postId))
      .collect();
    for (const version of versions) await ctx.db.delete(version._id);
    await ctx.db.delete(postId);
    return { deleted: true, ownerTag: post.ownerTag };
  },
});

/** Master-only: lock any drop behind a new 4-digit PIN, or clear its PIN. */
export const ownerSetDropPin = mutation({
  args: { postId: v.id("posts"), pinHash: v.optional(v.string()) },
  handler: async (ctx, { postId, pinHash }) => {
    const { user } = await requireUser(ctx);
    if (!isOwner(user)) throw new Error("Dungeon Master privileges required");
    const post = await ctx.db.get(postId);
    if (!post) throw new Error("Drop not found");
    if (pinHash !== undefined && !PIN_HASH_RE.test(pinHash)) {
      throw new Error("Malformed PIN hash");
    }
    await ctx.db.patch(postId, { pinHash });
    return { locked: !!pinHash };
  },
});

/** Master-only: re-assign privacy (private reserve ↔ public feed). */
export const ownerSetDropPrivacy = mutation({
  args: { postId: v.id("posts"), reserved: v.boolean() },
  handler: async (ctx, { postId, reserved }) => {
    const { user } = await requireUser(ctx);
    if (!isOwner(user)) throw new Error("Dungeon Master privileges required");
    const post = await ctx.db.get(postId);
    if (!post) throw new Error("Drop not found");
    await ctx.db.patch(postId, { reserved });
    return { reserved };
  },
});
