import { getAuthUserId, invalidateSessions } from "@convex-dev/auth/server";
import { v } from "convex/values";
import type { Auth } from "convex/server";
import { Doc, Id } from "./_generated/dataModel";
import { internal } from "./_generated/api";
import { action, internalMutation, internalQuery, mutation, query } from "./_generated/server";
import { isOwner } from "./referrals";
import { pinHashMatches, resolveUserByTag } from "./util";

/**
 * Hellfire Account Wipe Engine (Specification Section 3).
 *
 * Master-owner only. Destroys a target account's profile record, every linked
 * artifact (drops, DM attachments, ghost messages, community files, burn notes,
 * voice notes), the whole social-graph edge set, and all push subscriptions —
 * then force-terminates every live session so the target is logged out and
 * cannot mint a new one from a cached refresh token.
 *
 * Authorization is two-factor by design: the caller must be @Zarif_Sarker AND
 * supply the dedicated 4-digit "Hellfire Wipe PIN". The PIN is only ever
 * persisted as `salt$sha256(salt+pin)`.
 */

const PIN_HASH_RE = /^[0-9a-f]{8}\$[0-9a-f]{64}$/;

export interface HellfireReport {
  targetTag: string;
  /** Present on the internal report only; stripped from the public result. */
  targetId?: string;
  posts: number;
  messages: number;
  ghostMessages: number;
  communityFiles: number;
  burnNotes: number;
  voiceNotes: number;
  follows: number;
  blocks: number;
  restrictions: number;
  referrals: number;
  pushSubscriptions: number;
  sessions: number;
  userDeleted: boolean;
}

type CountMap = Omit<HellfireReport, "targetTag" | "sessions" | "userDeleted">;

async function requireMaster(ctx: { auth: Auth; db: { get: (id: Id<"users">) => Promise<Doc<"users"> | null> } }) {
  const userId = await getAuthUserId(ctx);
  if (!userId) throw new Error("Sign in required");
  const me = await ctx.db.get(userId);
  if (!me) throw new Error("Sign in required");
  if (!isOwner(me)) throw new Error("Master owner privileges required (@Zarif_Sarker only)");
  return me;
}

// ── Authorization ─────────────────────────────────────────────────────────

/** Owner-only: is a Hellfire Wipe PIN configured yet? */
export const hellfireStatus = query({
  args: {},
  handler: async (ctx): Promise<{ configured: boolean }> => {
    const me = await requireMaster(ctx);
    return { configured: !!me.hellfirePinHash };
  },
});

/** Master only, set-once: install the 4-digit Hellfire Wipe PIN. */
export const setHellfirePin = mutation({
  args: { pinHash: v.string() },
  handler: async (ctx, { pinHash }): Promise<{ ok: true }> => {
    const me = await requireMaster(ctx);
    if (me.hellfirePinHash) {
      throw new Error("Hellfire Wipe PIN is already set and cannot be changed");
    }
    if (!PIN_HASH_RE.test(pinHash)) throw new Error("Malformed PIN hash");
    await ctx.db.patch(me._id, { hellfirePinHash: pinHash });
    return { ok: true };
  },
});

// ── Target resolution + counting (internal) ────────────────────────────────

/** Normalises "@tag" / "tag" and resolves the account row. Never the master. */
async function resolveTarget(db: any, tag: string): Promise<Doc<"users">> {
  const clean = (tag ?? "").trim();
  if (!clean) throw new Error("Enter the target account tag");
  const candidates = [clean, clean.startsWith("@") ? clean : `@${clean}`];
  let target: Doc<"users"> | null = null;
  for (const c of candidates) {
    target = await resolveUserByTag(db, c);
    if (target) break;
    target = await resolveUserByTag(db, c.toLowerCase());
    if (target) break;
  }
  if (!target) throw new Error(`No account found for "${tag}"`);
  if (isOwner(target)) throw new Error("Refusing to wipe the master owner account");
  return target;
}

const TABLES = [
  "posts",
  "messages",
  "ghostMessages",
  "communityFiles",
  "burnNotes",
  "voiceNotes",
  "follows",
  "blocks",
  "restrictions",
  "pushSubscriptions",
] as const;

/** Read-only pass: everything that would be destroyed, plus live sessions. */
export const _targetReport = internalQuery({
  args: { tag: v.string() },
  handler: async (ctx, { tag }): Promise<HellfireReport> => {
    const target = await resolveTarget(ctx.db, tag);
    const db = ctx.db as any;
    const id = target._id;
    const count = async (rows: Promise<unknown[]>) => (await rows).length;

    let sessions = 0;
    try {
      sessions = await count(
        db
          .query("authSessions")
          .withIndex("by_user", (q: any) => q.eq("userId", id))
          .collect(),
      );
    } catch {
      sessions = 0;
    }

    return {
      targetTag: target.tag ?? tag,
      targetId: id as unknown as string,
      posts: await count(db.query("posts").withIndex("by_owner", (q: any) => q.eq("ownerId", id)).collect()),
      messages:
        (await count(db.query("messages").withIndex("by_to_time", (q: any) => q.eq("toId", id)).collect())) +
        (await count(db.query("messages").withIndex("by_from_time", (q: any) => q.eq("fromId", id)).collect())),
      ghostMessages: await count(
        db.query("ghostMessages").withIndex("by_to_time", (q: any) => q.eq("toId", id)).collect(),
      ),
      communityFiles: await count(
        db.query("communityFiles").withIndex("by_owner", (q: any) => q.eq("ownerId", id)).collect(),
      ),
      burnNotes: await count(db.query("burnNotes").withIndex("by_owner", (q: any) => q.eq("ownerId", id)).collect()),
      voiceNotes: await count(db.query("voiceNotes").withIndex("by_owner", (q: any) => q.eq("ownerId", id)).collect()),
      follows:
        (await count(db.query("follows").withIndex("by_follower", (q: any) => q.eq("followerId", id)).collect())) +
        (await count(db.query("follows").withIndex("by_following", (q: any) => q.eq("followingId", id)).collect())),
      blocks:
        (await count(db.query("blocks").withIndex("by_blocker", (q: any) => q.eq("blockerId", id)).collect())) +
        (await count(db.query("blocks").withIndex("by_blocked", (q: any) => q.eq("blockedId", id)).collect())),
      restrictions:
        (await count(
          db.query("restrictions").withIndex("by_restricter", (q: any) => q.eq("restricterId", id)).collect(),
        )) +
        (await count(
          db.query("restrictions").withIndex("by_restricted", (q: any) => q.eq("restrictedId", id)).collect(),
        )),
      referrals: await count(
        db
          .query("referrals")
          .filter((q: any) => q.or(q.eq(q.field("redeemedBy"), id), q.eq(q.field("createdBy"), id)))
          .collect(),
      ),
      pushSubscriptions: await count(
        db.query("pushSubscriptions").withIndex("by_user", (q: any) => q.eq("userId", id)).collect(),
      ),
      sessions,
      userDeleted: false,
    };
  },
});

// ── The destructive sweep ────────────────────────────────────────────────

/**
 * Permanently destroys the account. Called only by `hellfireWipe` after both
 * the master check and the PIN check have already passed, so it re-validates
 * nothing — it is the destructive half of a two-step authorization.
 */
export const _sweepTarget = internalMutation({
  args: { userId: v.id("users") },
  handler: async (ctx, { userId }): Promise<CountMap> => {
    const db = ctx.db;
    const out: CountMap = {
      posts: 0,
      messages: 0,
      ghostMessages: 0,
      communityFiles: 0,
      burnNotes: 0,
      voiceNotes: 0,
      follows: 0,
      blocks: 0,
      restrictions: 0,
      referrals: 0,
      pushSubscriptions: 0,
    };

    // ── Artifacts ──────────────────────────────────────────────────────
    for (const p of await db
      .query("posts")
      .withIndex("by_owner", (q) => q.eq("ownerId", userId))
      .collect()) {
      await db.delete(p._id);
      out.posts += 1;
    }
    for (const m of await db
      .query("messages")
      .withIndex("by_to_time", (q) => q.eq("toId", userId))
      .collect()) {
      await db.delete(m._id);
      out.messages += 1;
    }
    for (const m of await db
      .query("messages")
      .withIndex("by_from_time", (q) => q.eq("fromId", userId))
      .collect()) {
      await db.delete(m._id);
      out.messages += 1;
    }
    for (const g of await db
      .query("ghostMessages")
      .withIndex("by_to_time", (q) => q.eq("toId", userId))
      .collect()) {
      await db.delete(g._id);
      out.ghostMessages += 1;
    }
    for (const c of await db
      .query("communityFiles")
      .withIndex("by_owner", (q) => q.eq("ownerId", userId))
      .collect()) {
      await db.delete(c._id);
      out.communityFiles += 1;
    }
    for (const n of await db
      .query("burnNotes")
      .withIndex("by_owner", (q) => q.eq("ownerId", userId))
      .collect()) {
      await db.delete(n._id);
      out.burnNotes += 1;
    }
    for (const v of await db
      .query("voiceNotes")
      .withIndex("by_owner", (q) => q.eq("ownerId", userId))
      .collect()) {
      await db.delete(v._id);
      out.voiceNotes += 1;
    }
    for (const p of await db
      .query("pushSubscriptions")
      .withIndex("by_user", (q) => q.eq("userId", userId))
      .collect()) {
      await db.delete(p._id);
      out.pushSubscriptions += 1;
    }

    // ── Social graph, both directions ──────────────────────────────────
    for (const [table, index, field] of [
      ["follows", "by_follower", "followerId"],
      ["follows", "by_following", "followingId"],
      ["blocks", "by_blocker", "blockerId"],
      ["blocks", "by_blocked", "blockedId"],
      ["restrictions", "by_restricter", "restricterId"],
      ["restrictions", "by_restricted", "restrictedId"],
    ] as const) {
      const rows = await (db as any)
        .query(table)
        .withIndex(index, (q: any) => q.eq(field, userId))
        .collect();
      for (const r of rows) await db.delete(r._id);
      if (table === "follows") out.follows += rows.length;
      else if (table === "blocks") out.blocks += rows.length;
      else out.restrictions += rows.length;
    }

    // Referral rows: the target can neither mint nor hold a live link.
    for (const r of await (db as any)
      .query("referrals")
      .filter((q: any) => q.or(q.eq(q.field("createdBy"), userId), q.eq(q.field("redeemedBy"), userId)))
      .collect()) {
      await db.delete(r._id);
      out.referrals += 1;
    }

    for (const l of await db
      .query("panicLocks")
      .withIndex("by_user", (q) => q.eq("userId", userId))
      .collect()) {
      await db.delete(l._id);
    }

    // ── The credential itself ──────────────────────────────────────────
    // The auth rows are removed here so the email/OAuth identity can never be
    // re-linked, then the user row is deleted, which frees the @tag for good.
    const authTables: [string, string][] = [
      ["authRefreshTokens", "sessionId"],
      ["authSessions", "userId"],
      ["authVerificationCodes", "userId"],
      ["authAccounts", "userId"],
    ];
    const sessionIds = new Set<string>();
    try {
      for (const s of await (db as any)
        .query("authSessions")
        .withIndex("by_user", (q: any) => q.eq("userId", userId))
        .collect()) {
        sessionIds.add(s._id);
        await db.delete(s._id);
      }
    } catch {
      /* deployment without the auth sessions table */
    }
    for (const [table, field] of authTables.slice(1)) {
      try {
        for (const row of await (db as any)
          .query(table)
          .withIndex("by_user", (q: any) => q.eq(field, userId))
          .collect()) {
          await db.delete(row._id);
        }
      } catch {
        /* table not present in this deployment */
      }
    }
    try {
      for (const rt of await (db as any).query("authRefreshTokens").collect()) {
        if (sessionIds.has(rt.sessionId)) await db.delete(rt._id);
      }
    } catch {
      /* no refresh tokens to purge */
    }

    await db.delete(userId);
    return out;
  },
});

/** Read-only preview for the Settings UI before the operator commits. */
export const hellfirePreview = query({
  args: { tag: v.string() },
  handler: async (ctx, { tag }): Promise<HellfireReport> => {
    await requireMaster(ctx);
    return await ctx.runQuery(internal.hellfire._targetReport, { tag });
  },
});

/**
 * Execute the wipe. An action, because terminating sessions requires Convex
 * Auth's `invalidateSessions`, which is action-only.
 */
export const hellfireWipe = action({
  args: { tag: v.string(), pin: v.string() },
  handler: async (ctx, { tag, pin }): Promise<HellfireReport> => {
    const master = await ctx.runQuery(internal.hellfire._requireMaster, {});
    if (!master.hellfirePinHash) throw new Error("No Hellfire Wipe PIN is configured");
    if (!pinHashMatches(master.hellfirePinHash, pin)) {
      throw new Error("Incorrect Hellfire Wipe PIN");
    }

    // Resolve + count first, then destroy. The report carries the target id so
    // the session sweep below hits the same account.
    const report = await ctx.runQuery(internal.hellfire._targetReport, { tag });
    const counts = await ctx.runMutation(internal.hellfire._sweepTarget, {
      userId: report.targetId as Id<"users">,
    });

    // Force-terminate: every access + refresh token is now unusable, so the
    // target is logged out and cannot recover from a cached refresh token.
    try {
      await invalidateSessions(ctx, { userId: report.targetId as Id<"users"> });
    } catch {
      // Already gone — the sweep deleted the session rows directly.
    }

    return { ...report, ...counts, targetId: undefined, userDeleted: true } as HellfireReport;
  },
});

/** Reusable master check for actions (which cannot share the query helper). */
export const _requireMaster = internalQuery({
  args: {},
  handler: async (ctx) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) throw new Error("Sign in required");
    const me = await ctx.db.get(userId);
    if (!me) throw new Error("Sign in required");
    if (!isOwner(me)) throw new Error("Master owner privileges required (@Zarif_Sarker only)");
    return { _id: me._id, hellfirePinHash: me.hellfirePinHash ?? null, tag: me.tag ?? null };
  },
});
