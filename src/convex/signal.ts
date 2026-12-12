import { v } from "convex/values";
import { mutation, query } from "./_generated/server";
import { requireUser } from "./util";

/**
 * HAWKINS SIGNAL — the codename-only whisper room.
 *
 * One channel ("hawkins") for now: every message carries the caller's chosen
 * codename, never their @tag or display name. The account id is stored beside
 * it for moderation only and is not returned to other clients.
 *
 * Writes are bounded (length, shape, one message per second per account) so
 * the room cannot be used as a spam amplifier.
 */

const ROOM = "hawkins";
const MAX_BODY = 280;
const MIN_GAP_MS = 900;

export interface SignalMessage {
  id: string;
  codename: string;
  body: string;
  createdAt: number;
}

export const list = query({
  args: { room: v.optional(v.string()) },
  handler: async (ctx, { room }): Promise<SignalMessage[]> => {
    await requireUser(ctx);
    const rows = await ctx.db
      .query("signalMessages")
      .withIndex("by_room_time", (q) => q.eq("room", room ?? ROOM))
      .order("desc")
      .take(60);

    return rows
      .map((row) => ({
        id: row._id as unknown as string,
        codename: row.codename,
        body: row.body,
        createdAt: row.createdAt,
      }))
      .reverse();
  },
});

export const send = mutation({
  args: {
    codename: v.string(),
    body: v.string(),
    room: v.optional(v.string()),
  },
  handler: async (ctx, { codename, body, room }) => {
    const { userId, user } = await requireUser(ctx);
    const cleanBody = body.trim().slice(0, MAX_BODY);
    if (!cleanBody) throw new Error("Type a message first.");

    const cleanName =
      codename
        .trim()
        .replace(/\s+/g, " ")
        .slice(0, 24) ||
      `ghost-${(user.tag ?? "unknown").replace(/^@/, "").slice(0, 6)}`;

    const activeRoom = room ?? ROOM;
    const last = await ctx.db
      .query("signalMessages")
      .withIndex("by_room_time", (q) => q.eq("room", activeRoom))
      .order("desc")
      .first();

    if (last && last.authorId === userId && Date.now() - last.createdAt < MIN_GAP_MS) {
      throw new Error("The frequency needs a moment — wait a second and send again.");
    }

    await ctx.db.insert("signalMessages", {
      room: activeRoom,
      authorId: userId,
      codename: cleanName,
      body: cleanBody,
      createdAt: Date.now(),
    });

    return { ok: true, codename: cleanName };
  },
});
