import { getAuthUserId, invalidateSessions } from "@convex-dev/auth/server";
import { v } from "convex/values";
import type { Auth } from "convex/server";
import { Doc, Id } from "./_generated/dataModel";
import { internal } from "./_generated/api";
import { action, internalMutation, internalQuery, mutation, query, type DatabaseReader } from "./_generated/server";
import { isOwner } from "./referrals";
import {
  isOwnerTag,
  pinHashMatches,
  resolveUserByTag,
  isQuarantined,
} from "./util";

/**
 * Hellfire Account Wipe Engine (Specification Section 3).
 *
 * Dungeon Master only. Destroys a target account's profile record, every linked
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

/**
 * Narrow structural view over `ctx.db` for the dynamic sweeps below.
 *
 * Convex Auth's system tables (`authSessions`, `authAccounts`, ...) are not
 * part of this deployment's generated DataModel, and the social-graph sweep
 * addresses its tables by runtime string, so those reads go through this
 * minimal interface instead of a blanket `any`.
 */
interface SystemTableDb {
  query(table: string): {
    /** Full-table scan (used only inside the auth-token sweep's try/catch). */
    collect(): Promise<SystemRow[]>;
    withIndex(
      name: string,
      range: (q: { eq: (field: string, value: unknown) => unknown }) => unknown,
    ): { collect(): Promise<SystemRow[]> };
    filter(
      predicate: (q: {
        field(name: string): unknown;
        eq(a: unknown, b: unknown): unknown;
        or(a: unknown, b: unknown): unknown;
      }) => unknown,
    ): { collect(): Promise<SystemRow[]> };
  };
}

interface SystemRow {
  _id: Id<"users">;
  [key: string]: unknown;
}

async function requireMaster(ctx: { auth: Auth; db: { get: (id: Id<"users">) => Promise<Doc<"users"> | null> } }) {
  const userId = await getAuthUserId(ctx);
  if (!userId) throw new Error("Sign in required");
  const me = await ctx.db.get(userId);
  if (!me) throw new Error("Sign in required");
  if (!isOwner(me)) throw new Error("Dungeon Master privileges required (@Zarif_Sarker only)");
  return me;
}

/** Master or Secondary Owner. Both may quarantine a target account. */
function isSecondary(user: {
  tag?: string;
  isSecondaryOwner?: boolean;
  role?: string;
}): boolean {
  // Compared against the tag directly rather than via `isOwner`, which takes a
  // full `Doc<"users">` and this helper is called with a loose shape.
  return (
    isOwnerTag(user.tag) ||
    !!user.isSecondaryOwner ||
    user.role === "secondary_owner"
  );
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
async function resolveTarget(db: DatabaseReader, tag: string): Promise<Doc<"users">> {
  const clean = (tag ?? "").trim();
  if (!clean) throw new Error("Enter the target account tag");
  const candidates = [clean, clean.startsWith("@") ? clean : `@${clean}`];
  let target: Doc<"users"> | null = null;
  for (const c of candidates) {
      target = await resolveUserByTag(db, c, { includeQuarantined: true });
      if (target) break;
      target = await resolveUserByTag(db, c.toLowerCase(), { includeQuarantined: true });
      if (target) break;
    }
  if (!target) throw new Error(`No account found for "${tag}"`);
  if (isOwner(target)) throw new Error("Refusing to wipe the Dungeon Master account");
  return target;
}

/** Read-only pass: everything that would be destroyed, plus live sessions. */
export const _targetReport = internalQuery({
  args: { tag: v.string() },
  handler: async (ctx, { tag }): Promise<HellfireReport> => {
    const target = await resolveTarget(ctx.db, tag);
    // System-table reads go through the narrow facade; see `SystemTableDb`.
    const db = ctx.db as unknown as SystemTableDb;
    const id = target._id;
    const count = async (rows: Promise<unknown[]>) => (await rows).length;

    let sessions = 0;
    try {
      sessions = await count(
        db
          .query("authSessions")
          // Convex Auth indexes sessions by `userId` — `by_user` does not
          // exist, so this count used to silently report 0 sessions.
          .withIndex("userId", (q) => q.eq("userId", id))
          .collect(),
      );
    } catch {
      sessions = 0;
    }

    return {
      targetTag: target.tag ?? tag,
      targetId: id as unknown as string,
      posts: await count(db.query("posts").withIndex("by_owner", (q) => q.eq("ownerId", id)).collect()),
      messages:
        (await count(db.query("messages").withIndex("by_to_time", (q) => q.eq("toId", id)).collect())) +
        (await count(db.query("messages").withIndex("by_from_time", (q) => q.eq("fromId", id)).collect())),
      ghostMessages: await count(
        db.query("ghostMessages").withIndex("by_to_time", (q) => q.eq("toId", id)).collect(),
      ),
      communityFiles: await count(
        db.query("communityFiles").withIndex("by_owner", (q) => q.eq("ownerId", id)).collect(),
      ),
      burnNotes: await count(db.query("burnNotes").withIndex("by_owner", (q) => q.eq("ownerId", id)).collect()),
      voiceNotes: await count(db.query("voiceNotes").withIndex("by_owner", (q) => q.eq("ownerId", id)).collect()),
      follows:
        (await count(db.query("follows").withIndex("by_follower", (q) => q.eq("followerId", id)).collect())) +
        (await count(db.query("follows").withIndex("by_following", (q) => q.eq("followingId", id)).collect())),
      blocks:
        (await count(db.query("blocks").withIndex("by_blocker", (q) => q.eq("blockerId", id)).collect())) +
        (await count(db.query("blocks").withIndex("by_blocked", (q) => q.eq("blockedId", id)).collect())),
      restrictions:
        (await count(
          db.query("restrictions").withIndex("by_restricter", (q) => q.eq("restricterId", id)).collect(),
        )) +
        (await count(
          db.query("restrictions").withIndex("by_restricted", (q) => q.eq("restrictedId", id)).collect(),
        )),
      referrals: await count(
        db
          .query("referrals")
          .filter((q) => q.or(q.eq(q.field("redeemedBy"), id), q.eq(q.field("createdBy"), id)))
          .collect(),
      ),
      pushSubscriptions: await count(
        db.query("pushSubscriptions").withIndex("by_user", (q) => q.eq("userId", id)).collect(),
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
    // Dynamic/system-table sweeps go through the narrow facade (see above).
    const sys = ctx.db as unknown as SystemTableDb;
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

    // A concurrent sweep (the guest presence cron) may already have removed
    // this row. That is "nothing left to destroy", never an error.
    if (!(await db.get(userId))) return out;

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

    // Device rows belong to the account too — remove them so nothing linked
    // to the wiped identity survives.
    try {
      for (const d of await db
        .query("devices")
        .withIndex("by_user", (q) => q.eq("userId", userId))
        .collect()) {
        await db.delete(d._id);
      }
    } catch {
      /* deployment without the devices table */
    }

    // File-registry rows for this account, so a wiped identity leaves no
    // dangling ownership record for the storage access check to find.
    for (const f of await db
      .query("files")
      .withIndex("by_owner", (q) => q.eq("ownerId", userId))
      .collect()) {
      await db.delete(f._id);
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
      const rows = await sys
        .query(table)
        .withIndex(index, (q) => q.eq(field, userId))
        .collect();
      for (const r of rows) await db.delete(r._id);
      if (table === "follows") out.follows += rows.length;
      else if (table === "blocks") out.blocks += rows.length;
      else out.restrictions += rows.length;
    }

    // Referral rows: the target can neither mint nor hold a live link.
    for (const r of await sys
      .query("referrals")
      .filter((q) => q.or(q.eq(q.field("createdBy"), userId), q.eq(q.field("redeemedBy"), userId)))
      .collect()) {
      await db.delete(r._id);
      out.referrals += 1;
    }

    // ── The credential itself ──────────────────────────────────────────
    // The auth rows are removed here so the email/OAuth identity can never be
    // re-linked, then the user row is deleted, which frees the @tag for good.
    //
    // Convex Auth names its indexes `userId`, `userIdAndProvider`, `sessionId`
    // and `accountId` — NOT `by_user`. Querying a non-existent index throws,
    // and the old `catch` swallowed that, so every wiped account silently left
    // its sessions, accounts and refresh tokens behind. That is the clutter
    // the guest sweep exists to remove, so the correct names are used here.
    const sessionIds = new Set<string>();
    try {
      for (const s of await sys
        .query("authSessions")
        .withIndex("userId", (q) => q.eq("userId", userId))
        .collect()) {
        sessionIds.add(s._id);
        await db.delete(s._id);
      }
    } catch {
      /* deployment without the auth sessions table */
    }

    const accountIds = new Set<string>();
    try {
      for (const account of await sys
        .query("authAccounts")
        .withIndex("userIdAndProvider", (q) => q.eq("userId", userId))
        .collect()) {
        accountIds.add(account._id);
        await db.delete(account._id);
      }
    } catch {
      /* table not present in this deployment */
    }

    try {
      for (const sessionId of sessionIds) {
        for (const rt of await sys
          .query("authRefreshTokens")
          .withIndex("sessionId", (q) => q.eq("sessionId", sessionId))
          .collect()) {
          await db.delete(rt._id);
        }
      }
    } catch {
      /* no refresh tokens to purge */
    }

    try {
      for (const accountId of accountIds) {
        for (const code of await sys
          .query("authVerificationCodes")
          .withIndex("accountId", (q) => q.eq("accountId", accountId))
          .collect()) {
          await db.delete(code._id);
        }
      }
    } catch {
      /* no pending codes */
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
    if (!isOwner(me)) throw new Error("Dungeon Master privileges required (@Zarif_Sarker only)");
    return { _id: me._id, hellfirePinHash: me.hellfirePinHash ?? null, tag: me.tag ?? null };
  },
});

// ─────────────────────────────────────────────────────────────────────────────
// Quarantine (Secondary Owner wipe) + Master restore
//
// A quarantine is deliberately NOT a destroy. The account is signed out and
// disappears from every directory, DM list, feed and follow graph, but the row,
// its credentials and all of its artifacts are retained verbatim so the Master
// Owner can restore it whole from the Quarantined Accounts dashboard.
//
// Absolute purge (`hellfireWipe`, or `deleteMyAccount`) is the irreversible path
// and still deletes everything including the auth identity, which is what frees
// the email/@tag for clean re-registration.
// ─────────────────────────────────────────────────────────────────────────────

export interface QuarantineRecord {
  tag: string | null;
  name: string | null;
  image: string | null;
  email: string | null;
  quarantinedAt: number;
  quarantinedByTag: string | null;
  reason: string | null;
  /** Retained artifact counts — proof that restore has something to bring back. */
  retained: { posts: number; messages: number; burnNotes: number; voiceNotes: number };
}

/**
 * Master + Secondary Owner identity, for the wipe UI to render correctly.
 *
 * Returns `null` for everyone else rather than throwing: this panel is mounted
 * in Settings for *every* signed-in account, and a throwing query would take
 * the whole Settings page down for ordinary users. `null` simply means "you
 * have no co-owner rights", and the panel renders nothing.
 */
export const wipeAuthority = query({
  args: {},
  handler: async (ctx) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) return null;
    const me = await ctx.db.get(userId);
    if (!me || !isSecondary(me)) return null;
    return {
      tag: me.tag ?? null,
      isMaster: isOwner(me),
      hasHellfirePin: !!me.hellfirePinHash,
      hasOwnerAccessPin: !!me.ownerAccessPinHash,
      /** Master may destroy outright; only the Master may restore. */
      canAbsolutePurge: isOwner(me),
      canRestore: isOwner(me),
    };
  },
});

/** Marks the target quarantined. Non-destructive — see the banner above. */
export const _markQuarantined = internalMutation({
  args: {
    userId: v.id("users"),
    byId: v.optional(v.id("users")),
    reason: v.optional(v.string()),
  },
  handler: async (ctx, { userId, byId, reason }): Promise<QuarantineRecord> => {
    const target = await ctx.db.get(userId);
    if (!target) throw new Error("Account no longer exists");
    if (isOwner(target)) throw new Error("Refusing to quarantine the Dungeon Master account");

    await ctx.db.patch(userId, {
      quarantined: true,
      quarantinedAt: Date.now(),
      quarantinedBy: byId,
      quarantineReason: reason,
    });

    const count = async (rows: Promise<unknown[]>) => (await rows).length;
    const by = byId ? await ctx.db.get(byId) : null;
    return {
      tag: target.tag ?? null,
      name: target.name ?? null,
      image: target.image ?? null,
      email: target.email ?? null,
      quarantinedAt: Date.now(),
      quarantinedByTag: by?.tag ?? null,
      reason: reason ?? null,
      retained: {
        posts: await count(ctx.db.query("posts").withIndex("by_owner", (q) => q.eq("ownerId", userId)).collect()),
        messages:
          (await count(ctx.db.query("messages").withIndex("by_to_time", (q) => q.eq("toId", userId)).collect())) +
          (await count(ctx.db.query("messages").withIndex("by_from_time", (q) => q.eq("fromId", userId)).collect())),
        burnNotes: await count(ctx.db.query("burnNotes").withIndex("by_owner", (q) => q.eq("ownerId", userId)).collect()),
        voiceNotes: await count(ctx.db.query("voiceNotes").withIndex("by_owner", (q) => q.eq("ownerId", userId)).collect()),
      },
    };
  },
});

/** Clears every quarantine field, returning the account to normal service. */
export const _clearQuarantine = internalMutation({
  args: { userId: v.id("users") },
  handler: async (ctx, { userId }): Promise<{ tag: string | null }> => {
    const target = await ctx.db.get(userId);
    if (!target) throw new Error("Account no longer exists");
    await ctx.db.patch(userId, {
      quarantined: undefined,
      quarantinedAt: undefined,
      quarantinedBy: undefined,
      quarantineReason: undefined,
    });
    return { tag: target.tag ?? null };
  },
});

/** Resolves a tag for admin use, including quarantined accounts. */
export const _resolveForAdmin = internalQuery({
  args: { tag: v.string() },
  handler: async (ctx, { tag }): Promise<Id<"users">> => {
    const target = await resolveTarget(ctx.db, tag);
    return target._id;
  },
});

/** Co-owner identity for actions. */
export const _requireCoOwner = internalQuery({
  args: {},
  handler: async (ctx) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) throw new Error("Sign in required");
    const me = await ctx.db.get(userId);
    if (!me) throw new Error("Sign in required");
    if (isQuarantined(me)) throw new Error("This account has been quarantined");
    if (!isSecondary(me)) throw new Error("Master or Secondary Owner privileges required");
    return {
      _id: me._id,
      isMaster: isOwner(me),
      hellfirePinHash: me.hellfirePinHash ?? null,
      ownerAccessPinHash: me.ownerAccessPinHash ?? null,
    };
  },
});

/**
 * Secondary Owner / Master "wipe": quarantines the target and force-terminates
 * every live session. Nothing is destroyed, so the Master can still restore it.
 *
 * Authorization: the caller proves their tier with the matching PIN — the Hellfire
 * Wipe PIN for the Master, the Owner Access PIN for a Secondary Owner.
 */
export const quarantineAccount = action({
  args: { tag: v.string(), pin: v.string(), reason: v.optional(v.string()) },
  handler: async (ctx, { tag, pin, reason }): Promise<QuarantineRecord> => {
    const me = await ctx.runQuery(internal.hellfire._requireCoOwner, {});
    const expected = me.isMaster ? me.hellfirePinHash : me.ownerAccessPinHash;
    if (!expected) {
      throw new Error(me.isMaster ? "No Hellfire Wipe PIN is configured" : "No Owner Access PIN on this account");
    }
    if (!pinHashMatches(expected, pin)) {
      throw new Error(me.isMaster ? "Incorrect Hellfire Wipe PIN" : "Incorrect Owner Access PIN");
    }

    const targetId = await ctx.runQuery(internal.hellfire._resolveForAdmin, { tag });
    const record = await ctx.runMutation(internal.hellfire._markQuarantined, {
      userId: targetId,
      byId: me._id,
      reason,
    });

    // Terminate sessions without deleting the auth rows, so the account is
    // locked out now but restorable later.
    try {
      await invalidateSessions(ctx, { userId: targetId });
    } catch {
      /* already had no live sessions */
    }
    return record;
  },
});

/** Master-only: the Quarantined Accounts list for the dashboard. */
export const listQuarantined = query({
  args: {},
  handler: async (ctx): Promise<QuarantineRecord[]> => {
    // Empty for non-masters instead of throwing: the route is reachable by any
    // signed-in account, and a thrown query would crash the page rather than
    // simply showing an empty trash. No data leaks either way.
    const userId = await getAuthUserId(ctx);
    if (!userId) return [];
    const me = await ctx.db.get(userId);
    if (!me || !isOwner(me)) return [];
    const rows = await ctx.db
      .query("users")
      .withIndex("by_quarantined", (q) => q.eq("quarantined", true))
      .collect();

    const byId = new Map<string, Doc<"users"> | null>();
    await Promise.all(
      rows.map(async (u) => {
        if (!u.quarantinedBy) return;
        if (!byId.has(u.quarantinedBy)) byId.set(u.quarantinedBy, await ctx.db.get(u.quarantinedBy));
      }),
    );

    const count = async (rows: Promise<unknown[]>) => (await rows).length;

    return await Promise.all(
      rows.map(async (u) => ({
        tag: u.tag ?? null,
        name: u.name ?? null,
        image: u.image ?? null,
        email: u.email ?? null,
        quarantinedAt: u.quarantinedAt ?? 0,
        quarantinedByTag: u.quarantinedBy ? byId.get(u.quarantinedBy)?.tag ?? null : null,
        reason: u.quarantineReason ?? null,
        // Real counts, not placeholders: this is what tells the Master that
        // restoring has something to bring back. Hardcoding zeros here (an
        // earlier version did) would have made the interface lie in exactly the
        // case it exists to resolve.
        retained: {
          posts: await count(ctx.db.query("posts").withIndex("by_owner", (q) => q.eq("ownerId", u._id)).collect()),
          messages:
            (await count(ctx.db.query("messages").withIndex("by_to_time", (q) => q.eq("toId", u._id)).collect())) +
            (await count(ctx.db.query("messages").withIndex("by_from_time", (q) => q.eq("fromId", u._id)).collect())),
          burnNotes: await count(ctx.db.query("burnNotes").withIndex("by_owner", (q) => q.eq("ownerId", u._id)).collect()),
          voiceNotes: await count(ctx.db.query("voiceNotes").withIndex("by_owner", (q) => q.eq("ownerId", u._id)).collect()),
        },
      })),
    );
  },
});

/** Master-only: bring a quarantined account back, with all data intact. */
export const restoreAccount = action({
  args: { tag: v.string() },
  handler: async (ctx, { tag }): Promise<{ restored: true; tag: string | null }> => {
    await ctx.runQuery(internal.hellfire._requireMaster, {});
    const targetId = await ctx.runQuery(internal.hellfire._resolveForAdmin, { tag });
    const out = await ctx.runMutation(internal.hellfire._clearQuarantine, { userId: targetId });
    return { restored: true, ...out };
  },
});

/**
 * User self-delete: the absolute path, identical to the Master's purge but
 * authorised by simply being signed in as the account being destroyed.
 *
 * Deleting `authAccounts` is what makes the email clean-registerable again.
 * The client is responsible for dropping its own IndexedDB/localStorage copies
 * — see `src/lib/purge.ts`, which runs immediately after this resolves.
 */
/** Internal: the caller's own account row, for the self-delete action. */
export const _selfAccount = internalQuery({
  args: {},
  handler: async (ctx): Promise<{ _id: Id<"users">; isMaster: boolean }> => {
    const userId = await getAuthUserId(ctx);
    if (!userId) throw new Error("Sign in required");
    const me = await ctx.db.get(userId);
    if (!me) throw new Error("Sign in required");
    return { _id: me._id, isMaster: isOwner(me) };
  },
});

export const deleteMyAccount = action({
  args: {},
  handler: async (ctx): Promise<{ deleted: true }> => {
    const me = await ctx.runQuery(internal.hellfire._selfAccount, {});
    const userId = me._id;
    if (me.isMaster) {
      throw new Error("The Dungeon Master account cannot be self-deleted");
    }
    await ctx.runMutation(internal.hellfire._sweepTarget, { userId });
    try {
      await invalidateSessions(ctx, { userId });
    } catch {
      /* the sweep already removed the session rows */
    }
    return { deleted: true };
  },
});
