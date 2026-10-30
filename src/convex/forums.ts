import { v } from "convex/values";
import { internalMutation, mutation, query } from "./_generated/server";
import { isOwnerTag, requireUser } from "./util";

const TITLE_MAX = 160;
const BODY_MAX = 12000;

/** Hard per-file ceiling, shared with the community wall. */
const MAX_FILE_BYTES = 200 * 1024 * 1024;
/** Inlined base64 relay cap, shared with the community wall. */
const MAX_INLINE_B64 = 850_000;

export const CATEGORIES = [
  { slug: "assignment-help", name: "Assignment Help", description: "Academic writing & problem solving", kind: "global" as const, order: 10 },
  { slug: "mod-apks", name: "Mod APK Requests & Downloads", description: "Modified APKs, mirrors and version notes", kind: "global" as const, order: 20 },
  { slug: "feature-suggestions", name: "App Feature Suggestions", description: "Ideas, requests and feedback", kind: "global" as const, order: 30 },
  { slug: "tech-support", name: "General Tech Support", description: "Troubleshooting, setup and bugs", kind: "global" as const, order: 40 },
  { slug: "media-assets", name: "Media Assets", description: "Sounds, images, templates, references", kind: "global" as const, order: 50 },
  { slug: "hawkins", name: "Hawkins / Upside-Down", description: "Restricted sector — Thursday exclusives apply", kind: "hawkins" as const, order: 90 },
] as const;

export type ForumCategory = (typeof CATEGORIES)[number];

export const listCategories = query({
  args: {},
  handler: async () => CATEGORIES,
});

/** Live thread count per category, keyed by slug — for pill badges and the header. */
export const categoryCounts = query({
  args: {},
  handler: async (ctx) => {
    const counts: Record<string, number> = {};
    for (const cat of CATEGORIES) {
      // Matches the listThreads cap so what the badge shows and what the
      // category page can render always agree.
      const rows = await ctx.db
        .query("forumThreads")
        .withIndex("by_category_created", (q) => q.eq("categorySlug", cat.slug))
        .take(200);
      counts[cat.slug] = rows.length;
    }
    return counts;
  },
});

export const listThreads = query({
  args: { categorySlug: v.string() },
  handler: async (ctx, { categorySlug }) => {
    const cat = CATEGORIES.find((c) => c.slug === categorySlug);
    if (!cat) throw new Error("Unknown category");

    const rows = await ctx.db
      .query("forumThreads")
      .withIndex("by_category_created", (q) => q.eq("categorySlug", categorySlug))
      .order("desc")
      .take(200);

    const rowsForThread = await Promise.all(
      rows.map(async (t) => {
        const replies = await ctx.db
          .query("forumReplies")
          .withIndex("by_thread_created", (q) => q.eq("threadId", t._id))
          .take(1000);
        return {
          _id: t._id,
          ownerTag: t.ownerTag,
          categorySlug: t.categorySlug,
          title: t.title,
          body: t.body,
          payload: t.payload ?? null,
          attachmentFileName: t.attachmentFileName ?? null,
          attachmentMime: t.attachmentMime ?? null,
          locked: t.locked,
          replyCount: replies.length,
          createdAt: t.createdAt,
        };
      }),
    );

    return {
      category: cat,
      threads: rowsForThread,
    };
  },
});

export const getThread = query({
  args: { threadId: v.id("forumThreads") },
  handler: async (ctx, { threadId }) => {
    const thread = await ctx.db.get(threadId);
    if (!thread) return null;    const replies = await ctx.db
          .query("forumReplies")
          .withIndex("by_thread_created", (q) => q.eq("threadId", threadId))
          .take(1000);

    return {
      _id: thread._id,
      ownerTag: thread.ownerTag,
      categorySlug: thread.categorySlug,
      title: thread.title,
      body: thread.body,
      payload: thread.payload ?? null,
      attachmentFileName: thread.attachmentFileName ?? null,
      attachmentMime: thread.attachmentMime ?? null,
      locked: thread.locked,
      createdAt: thread.createdAt,
      replies: replies.map((r) => ({
        _id: r._id,
        ownerTag: r.ownerTag,
        body: r.body,
        parentId: r.parentId ?? null,
        createdAt: r.createdAt,
      })),
    };
  },
});

export const createThread = mutation({
  args: {
    categorySlug: v.string(),
    title: v.string(),
    body: v.string(),
    storageKey: v.optional(v.string()),
    fileName: v.optional(v.string()),
    mime: v.optional(v.string()),
    size: v.optional(v.number()),
    payload: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const { userId, user } = await requireUser(ctx);
    if (!user.tag) throw new Error("Claim your @tag first");

    const cat = CATEGORIES.find((c) => c.slug === args.categorySlug);
    if (!cat) throw new Error("Unknown category");

    const title = args.title.trim();
    if (title.length < 3) throw new Error("Give the thread a title (3+ chars)");
    if (title.length > TITLE_MAX) throw new Error(`Title must be under ${TITLE_MAX} chars`);

    const body = args.body.trim();
    if (body.length < 3) throw new Error("Add some content (3+ chars)");
    if (body.length > BODY_MAX) throw new Error(`Body must be under ${BODY_MAX} chars`);

    const payload = args.payload;
    if (args.size !== undefined) {
      if (args.size <= 0) throw new Error("Empty file");
      if (args.size > MAX_FILE_BYTES) throw new Error("That file is over the 200 MB limit");
      if (payload && payload.length > MAX_INLINE_B64) {
        throw new Error("Inline payload exceeds the relay cap");
      }
    }

    // Hawkins sector: Thursday-exclusives-gated for now; UI is the gate, but
    // the backend can defend it later without changing the contract.
    if (cat.kind === "hawkins") {
      const isThursday = isThursdayLocal();
      if (!isThursday) {
        throw new Error("The Upside-Down sector only opens on Thursdays");
      }
    }

    const id = await ctx.db.insert("forumThreads", {
      ownerId: userId,
      ownerTag: user.tag,
      categorySlug: args.categorySlug,
      title,
      body,
      payload,
      attachmentFileName: args.fileName,
      attachmentMime: args.mime,
      locked: false,
      createdAt: Date.now(),
    });

    return id;
  },
});

export const createReply = mutation({
  args: {
    threadId: v.id("forumThreads"),
    body: v.string(),
    parentId: v.optional(v.id("forumReplies")),
  },
  handler: async (ctx, args) => {
    const { userId, user } = await requireUser(ctx);
    if (!user.tag) throw new Error("Claim your @tag first");

    const thread = await ctx.db.get(args.threadId);
    if (!thread) throw new Error("Thread not found");

    const body = args.body.trim();
    if (body.length < 1) throw new Error("Reply cannot be empty");
    if (body.length > BODY_MAX) throw new Error(`Body must be under ${BODY_MAX} chars`);

    if (thread.locked) throw new Error("This thread is locked");

    await ctx.db.insert("forumReplies", {
      threadId: args.threadId,
      ownerId: userId,
      ownerTag: user.tag,
      body,
      parentId: args.parentId,
      createdAt: Date.now(),
    });
  },
});

export const removeThread = mutation({
  args: { threadId: v.id("forumThreads") },
  handler: async (ctx, { threadId }) => {
    const { user } = await requireUser(ctx);
    const thread = await ctx.db.get(threadId);
    if (!thread) return;
    if (thread.ownerTag !== user.tag && !isOwnerTag(user.tag)) {
      throw new Error("Not your thread");
    }
    await ctx.db.delete(threadId);
  },
});

export const removeReply = mutation({
  args: { replyId: v.id("forumReplies") },
  handler: async (ctx, { replyId }) => {
    const { user } = await requireUser(ctx);
    const reply = await ctx.db.get(replyId);
    if (!reply) return;
    if (reply.ownerTag !== user.tag && !isOwnerTag(user.tag)) {
      throw new Error("Not your reply");
    }
    await ctx.db.delete(replyId);
  },
});

export const pinThread = mutation({
  args: { threadId: v.id("forumThreads"), locked: v.boolean() },
  handler: async (ctx, { threadId, locked }) => {
    const { user } = await requireUser(ctx);
    const thread = await ctx.db.get(threadId);
    if (!thread) throw new Error("Thread not found");
    if (thread.ownerTag !== user.tag && !isOwnerTag(user.tag)) {
      throw new Error("Not your thread");
    }
    await ctx.db.patch(threadId, { locked });
  },
});

export const listThursdaysState = query({
  args: {},
  handler: async (ctx) => {
    const today = todayKey();
    const row = await ctx.db
      .query("thursdayState")
      .withIndex("by_date", (q) => q.eq("date", today))
      .first();
    return row
      ? { date: row.date, unlocked: row.unlocked, activatedAt: row.activatedAt }
      : { date: today, unlocked: false, activatedAt: null };
  },
});

export const unlockThursday = mutation({
  args: {},
  handler: async (ctx) => {
    const today = todayKey();
    if (!isThursdayLocal()) {
      throw new Error("Today isn't Thursday — the Upside-Down stays closed");
    }
    const existing = await ctx.db
      .query("thursdayState")
      .withIndex("by_date", (q) => q.eq("date", today))
      .first();

    if (!existing) {
      const id = await ctx.db.insert("thursdayState", {
        date: today,
        unlocked: true,
        activatedAt: Date.now(),
      });
      return { id, date: today, unlocked: true, activatedAt: Date.now() };
    }

    if (!existing.unlocked) {
      await ctx.db.patch(existing._id, { unlocked: true, activatedAt: Date.now() });
    }
    return { id: existing._id, date: existing.date, unlocked: true, activatedAt: existing.activatedAt ?? Date.now() };
  },
});

export const purgeThursdayState = internalMutation({
  args: {},
  handler: async (ctx) => {
    // Keep the table tiny: drop stale rows older than a week.
    const cutoff = Date.now() - 7 * 24 * 60 * 60 * 1000;
    const stale = await ctx.db
      .query("thursdayState")
      .filter((q) => q.lt(q.field("activatedAt"), cutoff))
      .collect();
    for (const row of stale) {
      await ctx.db.delete(row._id);
    }
    return stale.length;
  },
});

// ── Shared helpers ──────────────────────────────────────────────────────────

/** Calendar-date key in UTC, e.g. "2026-10-06". */
function todayKey(): string {
  const d = new Date();
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, "0");
  const day = String(d.getUTCDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

/** Whether the current local calendar day is Thursday. */
function isThursdayLocal(): boolean {
  return new Date().getDay() === 4;
}
