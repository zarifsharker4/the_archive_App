import { getAuthUserId, invalidateSessions } from "@convex-dev/auth/server";
import { v } from "convex/values";
import { internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import {
  internalAction,
  internalMutation,
  internalQuery,
  mutation,
} from "./_generated/server";
import { isGuestTag, isGuestUser, isOwnerTag } from "./util";

/**
 * Guest session lifecycle — the server half of "a guest never outlives the tab".
 *
 * A guest is an anonymous Convex Auth session with a server-allocated
 * `@guest_N` handle. Because anyone can mint one in a single click, the users
 * table used to accumulate abandoned rows forever: profile + auth account +
 * session + whatever drops and DMs the session created.
 *
 * Three mechanisms now keep that table clean:
 *
 *   1. **Heartbeat** — while a guest tab is visible the client pings
 *      `heartbeat` (~every 40s), which stamps `users.lastSeenAt`.
 *   2. **Leave** — `pagehide` / an inherited session on the next document
 *      calls `leave`, which schedules an immediate, guarded sweep.
 *   3. **Presence timeout** — the cron calls `purgeStaleGuests`, which sweeps
 *      every guest whose heartbeat stopped more than `GUEST_TTL_MS` ago (plus
 *      legacy guest rows that never had a heartbeat).
 *
 * Every sweep re-reads the row and refuses to touch a verified account, the
 * Dungeon Master, or anything that stopped looking like a guest. Destructive work
 * reuses `hellfire._sweepTarget`, the same audited deletion path the owner's
 * Hellfire wipe and self-delete use, so a guest leaves no auth rows, sessions,
 * posts, DMs, follows or push subscriptions behind.
 */

/** A guest that stops beating for this long is abandoned. */
const GUEST_TTL_MS = 15 * 60 * 1000;

/** How many guests one cron run sweeps per round. */
const BATCH = 20;

/** Keep the heartbeat write rate sane — one write per guest per 40s at most. */
const HEARTBEAT_WRITE_MS = 40 * 1000;

/**
 * Is this row safe to auto-delete as an abandoned guest?
 *
 * Deliberately stricter than `isGuestUser`: a session that has since been
 * converted into a real account may still carry `isAnonymous` from its guest
 * origin, so a proven email, a permanent @tag or the owner handle all veto the
 * sweep. Only a genuinely throwaway identity is ever destroyed.
 */
function isSweepableGuest(user: {
  tag?: string | null;
  isAnonymous?: boolean;
  isTempMaster?: boolean;
  email?: string | null;
  emailVerificationTime?: number | null;
}): boolean {
  // Temporary Master is a throwaway guest that holds Master privileges: it
  // lives only while its tab is open and is swept like any other guest.
  if (user.isTempMaster === true) return true;
  if (isOwnerTag(user.tag)) return false;
  if (user.email) return false;
  if (user.emailVerificationTime) return false;
  if (user.tag && !isGuestTag(user.tag)) return false;
  return isGuestUser(user);
}

/**
 * Client heartbeat. Returns `{ guest: false }` for every account that is not a
 * guest, so the client can stop pinging as soon as the session becomes a real
 * account (or is signed out).
 */
export const heartbeat = mutation({
  args: {},
  handler: async (ctx) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) return { guest: false, lastSeenAt: null };

    const user = await ctx.db.get(userId);
    if (!user || !isSweepableGuest(user)) {
      return { guest: false, lastSeenAt: null };
    }

    const now = Date.now();
    if (!user.lastSeenAt || now - user.lastSeenAt >= HEARTBEAT_WRITE_MS) {
      await ctx.db.patch(userId, { lastSeenAt: now });
    }
    return { guest: true, lastSeenAt: now };
  },
});

/**
 * Best-effort "this tab is going away" signal. Called from `pagehide` and from
 * the next document load when it inherits a guest session, so a closed tab is
 * swept now instead of waiting for the presence timeout.
 *
 * A sweep is scheduled rather than run inline so the responding mutation stays
 * fast; the sweep itself re-validates that the row is still a guest.
 */
export const leave = mutation({
  args: {},
  handler: async (ctx) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) return { scheduled: false };

    const user = await ctx.db.get(userId);
    if (!user || !isSweepableGuest(user)) {
      return { scheduled: false };
    }

    await ctx.scheduler.runAfter(0, internal.guestCleanup.sweepGuest, {
      userId,
    });
    return { scheduled: true };
  },
});

/** Re-read a candidate row and decide whether it is still sweepable. */
export const _guestCandidate = internalQuery({
  args: { userId: v.id("users") },
  handler: async (
    ctx,
    { userId },
  ): Promise<{ status: "gone" | "keep" | "sweep"; tag: string | null }> => {
    const user = await ctx.db.get(userId);
    if (!user) return { status: "gone", tag: null };
    if (!isSweepableGuest(user)) {
      // Converted accounts can still carry `isAnonymous` from their guest
      // origin. They are kept, and the flag is cleared so the presence index
      // stops returning them forever.
      return { status: "keep", tag: user.tag ?? null };
    }
    return { status: "sweep", tag: user.tag ?? null };
  },
});

/**
 * Clear a stale `isAnonymous` flag on an account that has since become a real
 * member (proven email or permanent @tag). Never deletes anything.
 */
export const _clearAnonymousFlag = internalMutation({
  args: { userId: v.id("users") },
  handler: async (ctx, { userId }) => {
    const user = await ctx.db.get(userId);
    if (!user || !user.isAnonymous) return { cleared: false };
    if (!user.email && !(user.tag && !isGuestTag(user.tag))) {
      return { cleared: false };
    }
    await ctx.db.patch(userId, { isAnonymous: undefined });
    return { cleared: true };
  },
});

/** Internal destructive half for one guest: auth rows, content, then the row. */
export const sweepGuest = internalAction({
  args: { userId: v.id("users") },
  handler: async (ctx, { userId }): Promise<{ deleted: boolean }> => {
    const candidate = await ctx.runQuery(internal.guestCleanup._guestCandidate, {
      userId,
    });
    if (candidate.status === "gone") return { deleted: false };
    if (candidate.status === "keep") {
      await ctx.runMutation(internal.guestCleanup._clearAnonymousFlag, {
        userId,
      });
      return { deleted: false };
    }

    // Same audited sweep the Hellfire wipe uses: posts, DMs, ghost messages,
    // community files, burn/voice notes, follows, blocks, restrictions,
    // referrals, push subscriptions, auth sessions/accounts, then the user row.
    await ctx.runMutation(internal.hellfire._sweepTarget, { userId });

    // Belt and braces: Convex Auth's own helper also drops every access/refresh
    // token for the account. It runs after the row sweep, where it is a no-op
    // on an already-empty session set, and covers any auth table the sweep did
    // not know about.
    try {
      await invalidateSessions(ctx, { userId });
    } catch {
      /* already gone */
    }

    // Anonymous drops addressed to this guest's @tag are session-bound too.
    if (candidate.tag) {
      await ctx.runMutation(internal.guestCleanup._purgeGuestDrops, {
        tag: candidate.tag,
      });
    }
    return { deleted: true };
  },
});

/** Delete anonymous drops addressed to a guest handle. */
export const _purgeGuestDrops = internalMutation({
  args: { tag: v.string() },
  handler: async (ctx, { tag }) => {
    const rows = await ctx.db
      .query("guestDrops")
      .withIndex("by_tag", (q) => q.eq("toTag", tag))
      .take(100);
    for (const row of rows) await ctx.db.delete(row._id);
    return { deleted: rows.length };
  },
});

/**
 * Candidate guests for the presence sweep.
 *
 * Two passes:
 *   - the `by_anonymous_lastSeen` index for guests that heartbeat at least
 *     once (the normal case), and
 *   - a bounded scan for legacy guest rows created before heartbeats existed,
 *     which have no `lastSeenAt` to range on.
 */
export const _staleGuests = internalQuery({
  args: {},
  handler: async (ctx) => {
    const now = Date.now();
    const cutoff = now - GUEST_TTL_MS;

    const stale = await ctx.db
      .query("users")
      .withIndex("by_anonymous_lastSeen", (q) =>
        q.eq("isAnonymous", true).lt("lastSeenAt", cutoff),
      )
      // Over-read a little: converted accounts can still sit in the index until
      // their flag is cleared, and they must not consume the whole batch.
      .take(BATCH * 4);

    const picked = new Set<Id<"users">>(stale.map((u) => u._id));
    if (stale.length < BATCH) {
      const legacy = await ctx.db.query("users").take(400);
      for (const user of legacy) {
        if (picked.size >= BATCH) break;
        if (picked.has(user._id)) continue;
        if (!isSweepableGuest(user)) continue;
        if (user.lastSeenAt) continue;
        if (now - (user._creationTime ?? 0) < GUEST_TTL_MS) continue;
        stale.push(user);
        picked.add(user._id);
      }
    }

    return stale
      .slice(0, BATCH)
      .map((u) => ({ userId: u._id, tag: u.tag ?? null }));
  },
});

/**
 * Cron entry point: sweep abandoned guests in bounded rounds.
 *
 * `internalAction` (not a mutation) because each sweep runs through the
 * `sweepGuest` action, which itself calls the shared destructive mutation.
 */
export const purgeStaleGuests = internalAction({
  args: {},
  handler: async (ctx) => {
    let swept = 0;
    for (let round = 0; round < 5; round++) {
      const stale = await ctx.runQuery(internal.guestCleanup._staleGuests, {});
      if (stale.length === 0) break;
      for (const guest of stale) {
        const result = await ctx.runAction(internal.guestCleanup.sweepGuest, {
          userId: guest.userId,
        });
        if (result.deleted) swept += 1;
      }
      if (stale.length < BATCH) break;
    }
    return { swept };
  },
});
