import { ConvexError, v } from "convex/values";
import { Doc, Id } from "./_generated/dataModel";
import { mutation, query } from "./_generated/server";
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
    toTag: v.string(),
    body: v.optional(v.string()),
    attachment: v.optional(v.object(attachmentArgs)),
  },
  handler: async (ctx, { toTag, body, attachment }) => {
    const { userId, user } = await requireUser(ctx);
    if (!user.tag) throw new ConvexError("Claim your @tag first");
    if (!body?.trim() && !attachment) throw new ConvexError("Nothing to send");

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

    return rows.reverse();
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
