import { ConvexError, v } from "convex/values";
import { Doc, Id } from "./_generated/dataModel";
import { mutation, query } from "./_generated/server";
import { registerStoredFile } from "./files";
import { MAX_PAYLOAD_B64, MAX_THUMB_B64 } from "./posts.constants";
import {
  PIN_HASH_RE,
  isQuarantined,
  requireUser,
  resolveUserByTag,
  threadKeyOf,
} from "./util";

const attachmentArgs = {
  fileName: v.string(),
  mime: v.string(),
  originalSize: v.number(),
  compressedSize: v.number(),
  // Convex Storage id — universal cross-device download (see `files.ts`).
  storageId: v.optional(v.id("_storage")),
  payload: v.optional(v.string()),
  thumb: v.optional(v.string()),
  pinHash: v.optional(v.string()),
  onDeviceOnly: v.boolean(),
};

export type Conversation = {
  otherId: Id<"users">;
  otherTag: string;
  otherName?: string | null;
  otherImage?: string | null;
  lastAt: number;
  lastMine: boolean;
  lastText?: string;
  lastFileName?: string;
  unread: number;
  filtered: boolean;
};

export const sendMessage = mutation({
  args: {
    toTag: v.optional(v.string()),
    groupId: v.optional(v.id("dmGroups")),
    body: v.optional(v.string()),
    attachment: v.optional(v.object(attachmentArgs)),
  },
  handler: async (ctx, { toTag, groupId, body, attachment }) => {
    const { userId, user } = await requireUser(ctx);
    if (!user.tag) throw new ConvexError("Claim your @tag first");
    if (!body?.trim() && !attachment) throw new ConvexError("Nothing to send");

    if (attachment) {
      if (attachment.payload && attachment.payload.length > MAX_PAYLOAD_B64) {
        throw new ConvexError("Attachment exceeds relay cap");
      }
      if (attachment.thumb && attachment.thumb.length > MAX_THUMB_B64) {
        throw new ConvexError("Thumbnail too large");
      }
      if (attachment.pinHash && !PIN_HASH_RE.test(attachment.pinHash)) {
        throw new ConvexError("Invalid PIN hash");
      }

      // Cross-device guarantee (same as the grid-drop path): the uploaded
      // storage object gets a `files` registry row at send time, so any
      // signed-in member or receiving account can resolve the real bytes from
      // `files:getUrl` — never "never mirrored to cloud storage".
      if (attachment.storageId) {
        await registerStoredFile(ctx, attachment.storageId, userId);
      }
    }

    // ── Group DM thread: member check, no block filtering (group owners
    // manage membership), and every member sees the message.
    if (groupId) {
      const group = await ctx.db.get(groupId);
      if (!group) throw new ConvexError("This group chat no longer exists");
      if (!group.memberIds.includes(userId)) {
        throw new ConvexError("You are not a member of this group chat");
      }
      const now = Date.now();
      await ctx.db.patch(groupId, { lastAt: now });
      return await ctx.db.insert("messages", {
        threadKey: threadKeyOf(userId, userId),
        fromId: userId,
        fromTag: user.tag,
        // Group messages sit under the group index (`groupId`); `toId` keeps
        // the row self-addressed so the `users`-typed column stays valid.
        toId: userId,
        toTag: group.name,
        groupId,
        body,
        attachment,
        createdAt: now,
      });
    }

    if (!toTag?.trim()) throw new ConvexError("Nothing to send");
    const to = await resolveUserByTag(ctx.db, toTag);
    if (!to || !to.tag) throw new ConvexError(`No inbox found for ${toTag.trim()} — check the tag and try again.`);
    if (to._id === userId) throw new ConvexError("You can't message yourself");

    const blocked = await Promise.all([
      ctx.db
        .query("blocks")
        .withIndex("by_blocker", (q) => q.eq("blockerId", userId))
        .filter((q) => q.eq(q.field("blockedId"), to._id))
        .first(),
      ctx.db
        .query("blocks")
        .withIndex("by_blocker", (q) => q.eq("blockerId", to._id))
        .filter((q) => q.eq(q.field("blockedId"), userId))
        .first(),
    ]);
    if (blocked[0] || blocked[1]) {
      throw new ConvexError("Messaging unavailable between these accounts");
    }

    if (attachment) {
      if (attachment.payload && attachment.payload.length > MAX_PAYLOAD_B64) {
        throw new ConvexError("Attachment exceeds relay cap");
      }
      if (attachment.thumb && attachment.thumb.length > MAX_THUMB_B64) {
        throw new ConvexError("Thumbnail too large");
      }
      if (attachment.pinHash && !PIN_HASH_RE.test(attachment.pinHash)) {
        throw new ConvexError("Invalid PIN hash");
      }
    }

    return await ctx.db.insert("messages", {
      threadKey: threadKeyOf(userId, to._id),
      fromId: userId,
      fromTag: user.tag,
      toId: to._id,
      toTag: to.tag,
      body,
      attachment,
      createdAt: Date.now(),
    });
  },
});

/**
 * Create a named Group DM with one or more selected members. The creator is
 * always the first member and owner; a member who has since been deleted is
 * skipped so a stale directory row can never break group creation.
 */
export const createDmGroup = mutation({
  args: {
    name: v.string(),
    memberTags: v.array(v.string()),
  },
  handler: async (ctx, { name, memberTags }) => {
    const { userId, user } = await requireUser(ctx);
    if (!user.tag) throw new ConvexError("Claim your @tag first");
    const clean = name.trim();
    if (clean.length < 1 || clean.length > 60) {
      throw new ConvexError("Group name must be 1–60 characters");
    }

    const resolved = await Promise.all(
      memberTags.map(async (raw) => {
        const tag = raw.trim();
        if (!tag) return null;
        const found = await resolveUserByTag(ctx.db, tag);
        if (!found || found._id === userId) return null;
        return found._id;
      }),
    );
    const memberIds = Array.from(new Set([userId, ...resolved.filter((id) => id !== null)]));
    if (memberIds.length < 3) {
      throw new ConvexError("Pick at least two other members for a group chat");
    }

    return await ctx.db.insert("dmGroups", {
      name: clean,
      ownerId: userId,
      ownerTag: user.tag,
      memberIds,
      lastAt: Date.now(),
    });
  },
});

/** The signed-in caller's Group DMs, newest activity first. */
export const listGroups = query({
  args: {},
  handler: async (ctx) => {
    const { userId } = await requireUser(ctx);
    const groups = await ctx.db
      .query("dmGroups")
      .withIndex("by_last_at")
      .order("desc")
      .take(30);
    return groups.filter((g) => g.memberIds.includes(userId));
  },
});

export const listConversations = query({
  args: {},
  handler: async (ctx) => {
    const { userId, user } = await requireUser(ctx);
    if (!user.tag) return [];

    const [sent, received, blockedByMe, blockingMe, restrictedByMe] =
      await Promise.all([
        ctx.db
          .query("messages")
          .withIndex("by_from_time", (q) => q.eq("fromId", userId))
          .order("desc")
          .take(200),
        ctx.db
          .query("messages")
          .withIndex("by_to_time", (q) => q.eq("toId", userId))
          .order("desc")
          .take(200),
        ctx.db
          .query("blocks")
          .withIndex("by_blocker", (q) => q.eq("blockerId", userId))
          .collect(),
        ctx.db
          .query("blocks")
          .withIndex("by_blocked", (q) => q.eq("blockedId", userId))
          .collect(),
        ctx.db
          .query("restrictions")
          .withIndex("by_restricter", (q) => q.eq("restricterId", userId))
          .collect(),
      ]);

    const excluded = new Set<Id<"users">>([
      ...blockedByMe.map((b) => b.blockedId),
      ...blockingMe.map((b) => b.blockerId),
    ]);
    const filtered = new Set<Id<"users">>(
      restrictedByMe.map((r) => r.restrictedId),
    );

    type Entry = Conversation & { _unread: number };
    const threads = new Map<Id<"users">, Entry>();

    for (const m of [...sent, ...received]) {
      const otherId = m.fromId === userId ? m.toId : m.fromId;
      if (excluded.has(otherId)) continue;

      const entry: Entry = threads.get(otherId) ?? {
        otherId,
        otherTag: m.fromId === userId ? m.toTag : m.fromTag,
        lastAt: m.createdAt,
        lastMine: m.fromId === userId,
        unread: 0,
        _unread: 0,
        filtered: filtered.has(otherId),
      };
      if (m.createdAt > entry.lastAt || threads.size === 0) {
        entry.lastAt = m.createdAt;
        entry.lastMine = m.fromId === userId;
        entry.lastText = m.body ?? undefined;
        entry.lastFileName = m.attachment?.fileName;
      }
      if (m.fromId !== userId && !m.readAt) entry._unread += 1;
      threads.set(otherId, entry);
    }

    const out = Array.from(threads.values())
      .sort((a, b) => b.lastAt - a.lastAt)
      .slice(0, 30);

    // A quarantined counterpart must vanish from the DM list entirely. Resolved
    // here rather than in the loop so the 30-row cap is applied *after* the
    // hidden threads are removed (otherwise a wiped peer would silently eat a
    // slot in the visible list).
    //
    // The conversation and its resolved user are kept in the SAME object so the
    // pairing survives filtering — filtering `out` and `counterparts` as two
    // parallel arrays would silently mis-pair every entry after the first
    // hidden thread.
    const resolved = await Promise.all(
      out.map(async (c) => ({ c, u: await ctx.db.get(c.otherId) })),
    );

    return resolved
      .filter(({ u }) => !isQuarantined(u))
      .map(({ c, u }: { c: (typeof out)[number]; u: Doc<"users"> | null }) => {
        return {
          ...c,
          otherTag: u?.tag ?? c.otherTag,
          otherName: u?.name ?? null,
          otherImage: u?.image ?? null,
          unread: c._unread,
        } satisfies Conversation;
      });
  },
});

export const listMessages = query({
  args: { otherTag: v.string() },
  handler: async (ctx, { otherTag }) => {
    const { userId } = await requireUser(ctx);
    const other = await resolveUserByTag(ctx.db, otherTag);
    if (!other) throw new Error("User not found");

    const blocked = await Promise.all([
      ctx.db
        .query("blocks")
        .withIndex("by_blocker", (q) => q.eq("blockerId", userId))
        .filter((q) => q.eq(q.field("blockedId"), other._id))
        .first(),
      ctx.db
        .query("blocks")
        .withIndex("by_blocker", (q) => q.eq("blockerId", other._id))
        .filter((q) => q.eq(q.field("blockedId"), userId))
        .first(),
    ]);
    if (blocked[0] || blocked[1]) {
      throw new Error("Messaging unavailable between these accounts");
    }

    const rows = await ctx.db
      .query("messages")
      .withIndex("by_thread_time", (q) =>
        q.eq("threadKey", threadKeyOf(userId, other._id)),
      )
      .order("desc")
      .take(200);

    return rows.reverse().filter((m) => !m.hiddenFor?.includes(userId));
  },
});

/** Messages of one Group DM, oldest first; soft-deleted rows filtered. */
export const listGroupMessages = query({
  args: { groupId: v.id("dmGroups") },
  handler: async (ctx, { groupId }) => {
    const { userId } = await requireUser(ctx);
    const group = await ctx.db.get(groupId);
    if (!group || !group.memberIds.includes(userId)) return [];

    const rows = await ctx.db
      .query("messages")
      .withIndex("by_group_time", (q) => q.eq("groupId", groupId))
      .order("desc")
      .take(200);

    return rows.reverse().filter((m) => !m.hiddenFor?.includes(userId));
  },
});

/**
 * Delete for Me — a soft delete: the row is stamped with the caller's id in
 * `hiddenFor` so only they stop seeing it. Everyone else keeps the message.
 */
export const deleteMessageForMe = mutation({
  args: { messageId: v.id("messages") },
  handler: async (ctx, { messageId }) => {
    const { userId } = await requireUser(ctx);
    const m = await ctx.db.get(messageId);
    if (!m) return { hidden: false };
    const visible =
      m.fromId === userId ||
      m.toId === userId ||
      (m.groupId
        ? ((await ctx.db.get(m.groupId))?.memberIds.includes(userId) ?? false)
        : false);
    if (!visible) throw new ConvexError("You cannot delete someone else's copy");

    const hiddenFor = new Set(m.hiddenFor ?? []);
    hiddenFor.add(userId);
    await ctx.db.patch(m._id, { hiddenFor: [...hiddenFor] });
    return { hidden: true };
  },
});

/**
 * Delete for Everyone — a hard delete of the row for all participants. The
 * sender may always retract; inside a group the group owner may too.
 */
export const deleteMessageForEveryone = mutation({
  args: { messageId: v.id("messages") },
  handler: async (ctx, { messageId }) => {
    const { userId } = await requireUser(ctx);
    const m = await ctx.db.get(messageId);
    if (!m) return { deleted: false };
    if (m.groupId) {
      const group = await ctx.db.get(m.groupId);
      const mayPurge = m.fromId === userId || group?.ownerId === userId;
      if (!mayPurge) {
        throw new ConvexError("Only the sender or the group owner can delete for everyone");
      }
    } else if (m.fromId !== userId) {
      throw new ConvexError("Only the sender can delete for everyone");
    }
    await ctx.db.delete(m._id);
    return { deleted: true };
  },
});

export const markThreadRead = mutation({
  args: { otherTag: v.string() },
  handler: async (ctx, { otherTag }) => {
    const { userId } = await requireUser(ctx);
    const other = await resolveUserByTag(ctx.db, otherTag);
    if (!other) return;
    const unread = await ctx.db
      .query("messages")
      .withIndex("by_thread_time", (q) =>
        q.eq("threadKey", threadKeyOf(userId, other._id)),
      )
      .filter((q) =>
        q.and(
          q.eq(q.field("toId"), userId),
          q.eq(q.field("readAt"), undefined),
        ),
      )
      .collect();
    for (const m of unread) {
      await ctx.db.patch(m._id, { readAt: Date.now() });
    }
  },
});
