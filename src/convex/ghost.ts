import { getAuthUserId } from "@convex-dev/auth/server";
import { ConvexError, v } from "convex/values";
import { Doc, Id } from "./_generated/dataModel";
import { mutation, query } from "./_generated/server";
import {
  attachmentInput,
  readableFailure,
  sanitizeAttachment,
} from "./attachments";
import { acceptsAnonymousDrops } from "./inboxSettings";
import { normalizeTag, resolveUserByTag } from "./util";

const BODY_MAX = 1000;

// ── Public (no sign-in) ─────────────────────────────────────────────────────

/** Anyone with a /ghost/:tag link can drop an anonymous message or file. */
export const send = mutation({
  args: {
    toTag: v.string(),
    body: v.optional(v.string()),
    attachment: v.optional(v.object(attachmentInput)),
  },
  handler: async (ctx, { toTag, body, attachment }) => {
    try {
      // ── Validation ──────────────────────────────────────────────────────
      // Every rejection is a `ConvexError`, so the client receives the
      // human-readable text instead of an opaque server error.
      const normalized = normalizeTag(toTag);
      if (!normalized) {
        throw new ConvexError("Enter a recipient @tag");
      }
      const trimmedBody = (body ?? "").trim();
      if (!trimmedBody && !attachment) {
        throw new ConvexError("Write something or attach a file");
      }
      if (trimmedBody.length > BODY_MAX) {
        throw new ConvexError("Message too long (max 1000 chars)");
      }

      const clean = await sanitizeAttachment(ctx, attachment);

      // ── Resolve the recipient ───────────────────────────────────────────
      const to = await resolveUserByTag(ctx.db, normalized);
      if (!to || !to.tag) {
        throw new ConvexError(
          `No inbox found for ${normalized} — check the tag and try again.`,
        );
      }

      // The receiver's Inbox Settings decide whether anonymous delivery is
      // open at all. A missing row means the module's default (accept).
      if (!(await acceptsAnonymousDrops(ctx, to._id))) {
        throw new ConvexError(
          `${to.tag} has turned anonymous drops off. Nothing was sent.`,
        );
      }

      const id = await ctx.db.insert("ghostMessages", {
        toId: to._id,
        toTag: to.tag,
        body: trimmedBody || undefined,
        attachment: clean,
        colorSeed: Math.floor(Math.random() * 360),
        opened: false,
        createdAt: Date.now(),
      });
      return { id };
    } catch (err) {
      // A `ConvexError` already carries a readable message for the user;
      // anything else would reach the client as "Called by client".
      throw readableFailure(err, "Could not deliver the message");
    }
  },
});

// ── Receiver (signed in) ────────────────────────────────────────────────────

/**
 * The inbox is read-only metadata: a lapsed session or a quarantined account
 * gets an empty inbox rather than a failed query, so Nina Project can never
 * take a whole page down with it.
 */
async function readUserId(ctx: {
  auth: unknown;
  db: Parameters<typeof resolveUserByTag>[0] & {
    get: (id: Id<"users">) => Promise<Doc<"users"> | null>;
  };
}): Promise<Id<"users"> | null> {
  const userId = await getAuthUserId(ctx as never);
  if (!userId) return null;
  const user = await ctx.db.get(userId);
  if (!user || user.quarantined) return null;
  return userId;
}

export const listInbox = query({
  args: {},
  handler: async (ctx) => {
    const userId = await readUserId(ctx);
    if (!userId) return [];
    return await ctx.db
      .query("ghostMessages")
      .withIndex("by_to_time", (q) => q.eq("toId", userId))
      .order("desc")
      .take(100);
  },
});

export const unreadCount = query({
  args: {},
  handler: async (ctx) => {
    const userId = await readUserId(ctx);
    if (!userId) return 0;
    const rows = await ctx.db
      .query("ghostMessages")
      .withIndex("by_to_time", (q) => q.eq("toId", userId))
      .filter((q) => q.eq(q.field("opened"), false))
      .collect();
    return rows.length;
  },
});

export const markRead = mutation({
  args: {},
  handler: async (ctx) => {
    const userId = await readUserId(ctx);
    if (!userId) return;
    const unread = await ctx.db
      .query("ghostMessages")
      .withIndex("by_to_time", (q) => q.eq("toId", userId))
      .filter((q) => q.eq(q.field("opened"), false))
      .collect();
    for (const m of unread) {
      await ctx.db.patch(m._id, { opened: true });
    }
  },
});

/** Mark exactly one drop as read (used by auto-mark-read on open). */
export const markOneRead = mutation({
  args: { id: v.id("ghostMessages") },
  handler: async (ctx, { id }) => {
    const userId = await readUserId(ctx);
    if (!userId) return;
    const message = await ctx.db.get(id);
    if (!message || message.toId !== userId || message.opened) return;
    await ctx.db.patch(id, { opened: true });
  },
});

export const remove = mutation({
  args: { id: v.id("ghostMessages") },
  handler: async (ctx, { id }) => {
    const userId = await readUserId(ctx);
    if (!userId) throw new ConvexError("Sign in required");
    const message = await ctx.db.get(id);
    if (!message) return;
    if (message.toId !== userId)
      throw new ConvexError("That is not your Nina inbox");
    await ctx.db.delete(id);
  },
});

export type GhostMessage = Doc<"ghostMessages">;
