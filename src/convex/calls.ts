import { ConvexError, v } from "convex/values";
import { mutation, query } from "./_generated/server";
import { requireUser, resolveUserByTag } from "./util";

/**
 * Cerebro voice calls — WebRTC signalling only.
 *
 * The audio itself never touches Convex: the two browsers negotiate a direct
 * peer connection with an SDP offer/answer and trickled ICE candidates, and
 * this module is the mailbox that carries those few kilobytes between them.
 *
 * Why one table with the SDP inline: a call is a single short-lived document
 * (seconds to minutes), the offer/answer are written once, and the candidate
 * list stays tiny. Putting them in the call row means both peers subscribe to
 * one reactive query and see the other side's progress immediately — no
 * separate signal table, no ordering problem, no extra subscriptions.
 *
 * Status machine: `ringing` → `active` → `ended`, with `declined` and
 * `missed` as terminal outcomes. An unanswered ring is ignored by the inbox
 * query after `RING_TTL_MS`, so a caller who closed their tab can never leave
 * a permanently ringing card on the other side.
 */

const RING_TTL_MS = 90_000;

export const callIce = v.object({
  from: v.id("users"),
  candidate: v.string(),
  sdpMid: v.optional(v.string()),
  sdpMLineIndex: v.optional(v.number()),
});

/** Start ringing someone. The caller's browser posts its SDP right after. */
export const startCall = mutation({
  args: { toTag: v.string() },
  handler: async (ctx, { toTag }) => {
    const { userId, user } = await requireUser(ctx);
    if (!user.tag) throw new ConvexError("Claim your @tag first");
    const to = await resolveUserByTag(ctx.db, toTag);
    if (!to || !to.tag) {
      throw new ConvexError(`No one answers to ${toTag.trim()} — check the tag.`);
    }
    if (to._id === userId) throw new ConvexError("You can't call yourself");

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
      throw new ConvexError("Calling is unavailable between these accounts");
    }

    // One ring at a time per caller: a second press must not leave the first
    // card ringing forever on the other side.
    const previous = await ctx.db
      .query("calls")
      .withIndex("by_caller_status", (q) =>
        q.eq("callerId", userId).eq("status", "ringing"),
      )
      .collect();
    for (const row of previous) {
      await ctx.db.patch(row._id, {
        status: "ended",
        endedAt: Date.now(),
        endedBy: userId,
      });
    }

    return await ctx.db.insert("calls", {
      callerId: userId,
      callerTag: user.tag,
      calleeId: to._id,
      calleeTag: to.tag,
      status: "ringing",
      offerSdp: "",
      ice: [],
      createdAt: Date.now(),
    });
  },
});

/** The caller writes its offer once the browser has produced it. */
export const setOffer = mutation({
  args: { callId: v.id("calls"), offerSdp: v.string() },
  handler: async (ctx, { callId, offerSdp }) => {
    const { userId } = await requireUser(ctx);
    const call = await ctx.db.get(callId);
    if (!call) throw new ConvexError("This call no longer exists");
    if (call.callerId !== userId) throw new ConvexError("Only the caller can offer");
    if (call.status !== "ringing" && call.status !== "active") {
      throw new ConvexError("This call has already finished");
    }
    await ctx.db.patch(callId, { offerSdp });
    return { ok: true };
  },
});

/** The callee accepts: its answer SDP activates the call. */
export const answerCall = mutation({
  args: { callId: v.id("calls"), answerSdp: v.string() },
  handler: async (ctx, { callId, answerSdp }) => {
    const { userId } = await requireUser(ctx);
    const call = await ctx.db.get(callId);
    if (!call) throw new ConvexError("This call no longer exists");
    if (call.calleeId !== userId) throw new ConvexError("Only the receiver can answer");
    if (call.status === "ended" || call.status === "declined") {
      throw new ConvexError("This call has already finished");
    }
    await ctx.db.patch(callId, {
      status: "active",
      answerSdp,
      answeredAt: call.answeredAt ?? Date.now(),
    });
    return { ok: true };
  },
});

/** The callee declines before answering. */
export const declineCall = mutation({
  args: { callId: v.id("calls") },
  handler: async (ctx, { callId }) => {
    const { userId } = await requireUser(ctx);
    const call = await ctx.db.get(callId);
    if (!call) return { ok: true };
    if (call.calleeId !== userId && call.callerId !== userId) {
      throw new ConvexError("This call isn't yours");
    }
    if (call.status === "ended" || call.status === "declined") return { ok: true };
    await ctx.db.patch(callId, {
      status: "declined",
      endedAt: Date.now(),
      endedBy: userId,
    });
    return { ok: true };
  },
});

/** Hang up from either side, at any stage. */
export const endCall = mutation({
  args: { callId: v.id("calls") },
  handler: async (ctx, { callId }) => {
    const { userId } = await requireUser(ctx);
    const call = await ctx.db.get(callId);
    if (!call) return { ok: true };
    if (call.calleeId !== userId && call.callerId !== userId) {
      throw new ConvexError("This call isn't yours");
    }
    if (call.status === "ended" || call.status === "declined") return { ok: true };
    await ctx.db.patch(callId, {
      status: "ended",
      endedAt: Date.now(),
      endedBy: userId,
    });
    return { ok: true };
  },
});

/** Trickle one ICE candidate to the other side. */
export const addIce = mutation({
  args: {
    callId: v.id("calls"),
    candidate: v.string(),
    sdpMid: v.optional(v.string()),
    sdpMLineIndex: v.optional(v.number()),
  },
  handler: async (ctx, { callId, candidate, sdpMid, sdpMLineIndex }) => {
    const { userId } = await requireUser(ctx);
    const call = await ctx.db.get(callId);
    if (!call) return { ok: false };
    if (call.callerId !== userId && call.calleeId !== userId) {
      throw new ConvexError("This call isn't yours");
    }
    if (call.status !== "ringing" && call.status !== "active") return { ok: false };
    // Candidates are tiny (~120 bytes); the cap only guards a runaway loop.
    if (call.ice.length >= 120) return { ok: false };
    await ctx.db.patch(callId, {
      ice: [...call.ice, { from: userId, candidate, sdpMid, sdpMLineIndex }],
    });
    return { ok: true };
  },
});

/** Live call document — both peers subscribe to this one query. */
export const getCall = query({
  args: { callId: v.id("calls") },
  handler: async (ctx, { callId }) => {
    const { userId } = await requireUser(ctx);
    const call = await ctx.db.get(callId);
    if (!call) return null;
    if (call.callerId !== userId && call.calleeId !== userId) return null;
    return call;
  },
});

/**
 * The newest unanswered ring addressed to me, or null.
 *
 * Guests and signed-out sessions simply get null — they have no user row to
 * address, and the client hides the call affordance for them.
 */
export const incomingCall = query({
  args: {},
  handler: async (ctx) => {
    const { userId } = await requireUser(ctx);
    const rows = await ctx.db
      .query("calls")
      .withIndex("by_callee_status", (q) =>
        q.eq("calleeId", userId).eq("status", "ringing"),
      )
      .order("desc")
      .take(5);
    const fresh = rows.find((row) => Date.now() - row.createdAt < RING_TTL_MS);
    if (!fresh) return null;
    const caller = await ctx.db.get(fresh.callerId);
    return {
      _id: fresh._id,
      callerTag: fresh.callerTag,
      callerName: caller?.name ?? null,
      callerImage: caller?.image ?? null,
      createdAt: fresh.createdAt,
      hasOffer: fresh.offerSdp.length > 0,
    };
  },
});
