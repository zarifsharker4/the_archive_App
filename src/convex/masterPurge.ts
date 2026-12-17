import { getAuthUserId } from "@convex-dev/auth/server";
import { v } from "convex/values";
import { internal } from "./_generated/api";
import {
  action,
  internalAction,
  internalMutation,
  internalQuery,
  query,
  type ActionCtx,
} from "./_generated/server";
import { isOwnerEmail, isOwnerTag, OWNER_EMAILS } from "./util";

/**
 * Total master purge — wipe every account and every record.
 *
 * This is the deployment-level reset: it erases every user profile, every
 * stored credential, every live session and every piece of content, so the
 * deployment is left as empty as the day it was created and every visitor has
 * to register a fresh account from the website.
 *
 * It is deliberately `internal*`-only — nothing here is reachable from a
 * browser. It runs from the Convex CLI:
 *
 *   bun convex run masterPurge:purgeStats
 *   bun convex run masterPurge:purgeAllAccounts
 *
 * The work is batched (each `internalMutation` in the chain stays well inside
 * Convex's per-transaction document limits) and the orchestrating action loops
 * until every table reports empty, so a large database is swept in full rather
 * than partially truncated.
 *
 * Recovery: `referrals.ensureMasterOwner` promotes the account that signs in
 * with the owner address (`OWNER_EMAIL`) and re-materialises the master handle,
 * and `referrals.restoreSoleMasterOwner` can do it from the CLI. A total purge
 * therefore costs the Dungeon Master nothing but a fresh registration.
 */

/**
 * Content tables a total purge empties. `users` and the Convex Auth tables are
 * handled separately because they carry the credentials, and `pushVapidKeys`
 * is left in place: it holds the deployment's own VAPID key pair, not user
 * data, and deleting it would silently break notifications for everyone who
 * registers next.
 */
const CONTENT_TABLES = [
  "posts",
  "postVersions",
  "messages",
  "dmGroups",
  "calls",
  "follows",
  "blocks",
  "restrictions",
  "ghostMessages",
  "inboxSettings",
  "guestDrops",
  "referrals",
  "pushSubscriptions",
  "burnNotes",
  "notebooks",
  "economy",
  "coinLedger",
  "voiceNotes",
  "voiceSettings",
  "communityFiles",
  "forumThreads",
  "forumReplies",
  "files",
  "tagPins",
  "thursdayState",
  "lighthouse",
  "books",
  "emailOtpCodes",
  "magicLinks",
  "adUserState",
  "adInvites",
  "devices",
  "cerebroTemplates",
  "cerebroImages",
  "vecnaChat",
  "vecnaMedia",
  "vecnaPlans",
  "vecnaFlags",
  "vecnaAudit",
  "vecnaLinks",
  "vecnaApprovals",
  "accounts",
  "accountIdentities",
  "accountSessions",
  "rateLimits",
  "aiFailureLog",
] as const;

/** Convex Auth's own tables: credentials, sessions, refresh tokens, codes. */
const AUTH_TABLES = [
  "authAccounts",
  "authSessions",
  "authRefreshTokens",
  "authVerificationCodes",
] as const;

/** How many rows one transaction may touch. */
const BATCH = 200;

/** Tables this module is allowed to write to, guarded at runtime. */
const ALL_TABLES = new Set<string>(["users", ...AUTH_TABLES, ...CONTENT_TABLES]);

/** Row count per table, plus the user total. Used as a before/after check. */
export const purgeStats = internalQuery({
  args: {},
  handler: async (ctx) => {
    const counts: Record<string, number> = {};
    for (const table of ["users", ...AUTH_TABLES, ...CONTENT_TABLES]) {
      counts[table] = (await takeRows(ctx, table, BATCH + 1)).length;
    }
    return counts;
  },
});

/**
 * Read up to `limit` rows of a table.
 *
 * Wrapped in a try/catch because a deployment assembled at an older schema may
 * simply not have one of the auth tables; a missing table means "nothing to
 * purge", never a failed purge.
 */
async function takeRows(
  ctx: { db: unknown },
  table: string,
  limit: number,
): Promise<{ _id: unknown }[]> {
  if (!ALL_TABLES.has(table)) return [];
  try {
    const db = ctx.db as { query: (t: string) => { take: (n: number) => Promise<{ _id: unknown }[]> } };
    return await db.query(table).take(limit);
  } catch {
    return [];
  }
}

/** Delete up to `BATCH` accounts and every credential that points at them. */
export const _purgeUsersBatch = internalMutation({
  args: {},
  handler: async (ctx): Promise<{ deleted: number; hasMore: boolean }> => {
    const users = await takeRows(ctx, "users", BATCH);
    const db = ctx.db as unknown as {
      delete: (id: never) => Promise<void>;
      query: (t: string) => {
        withIndex: (
          name: string,
          fn: (q: unknown) => unknown,
        ) => { collect: () => Promise<{ _id: unknown }[]> };
      };
    };

    for (const user of users) {
      // Credentials first: a session or refresh token that outlives its user
      // row is exactly the kind of legacy state this purge exists to remove.
      for (const [table, field] of [
        ["authSessions", "userId"],
        ["authAccounts", "userId"],
        ["authVerificationCodes", "userId"],
      ] as const) {
        try {
          const rows = await db
            .query(table)
            .withIndex("by_user", (q) =>
              (q as { eq: (f: string, v: unknown) => unknown }).eq(field, user._id),
            )
            .collect();
          for (const row of rows) await db.delete(row._id as never);
        } catch {
          // Older deployment without the index — swept by `_purgeAuthBatch`.
        }
      }
      await db.delete(user._id as never);
    }

    const hasMore = (await takeRows(ctx, "users", 1)).length > 0;
    return { deleted: users.length, hasMore };
  },
});

/** Empty one table, one transaction at a time. */
export const _purgeTableBatch = internalMutation({
  args: { table: v.string() },
  handler: async (ctx, { table }): Promise<{ deleted: number; hasMore: boolean }> => {
    const rows = await takeRows(ctx, table, BATCH);
    const db = ctx.db as unknown as { delete: (id: never) => Promise<void> };
    for (const row of rows) {
      // Drop the stored bytes of a deleted row so no file outlives its account.
      const storageId = (row as unknown as { storageId?: unknown }).storageId;
      if (storageId) {
        try {
          await ctx.storage.delete(storageId as never);
        } catch {
          /* already gone */
        }
      }
      await db.delete(row._id as never);
    }
    return { deleted: rows.length, hasMore: rows.length === BATCH };
  },
});

export interface MasterPurgeReport {
  usersDeleted: number;
  authRowsDeleted: number;
  contentRowsDeleted: number;
  perTable: Record<string, number>;
  remaining: Record<string, number>;
}

/**
 * Sweep every account, credential and record. Loops the batched mutations
 * until each table reports empty, so the result is verifiable rather than
 * "probably done".
 */
export const purgeAllAccounts = internalAction({
  args: {},
  handler: async (ctx): Promise<MasterPurgeReport> => {
    const report: MasterPurgeReport = {
      usersDeleted: 0,
      authRowsDeleted: 0,
      contentRowsDeleted: 0,
      perTable: {},
      remaining: {},
    };

    // 1) Users + the credentials that reference them.
    for (;;) {
      const { deleted, hasMore } = await ctx.runMutation(
        internal.masterPurge._purgeUsersBatch,
        {},
      );
      report.usersDeleted += deleted;
      if (!hasMore) break;
    }

    // 2) Anything left in the auth tables (orphaned sessions, spent codes).
    for (const table of AUTH_TABLES) {
      for (;;) {
        const { deleted, hasMore } = await ctx.runMutation(
          internal.masterPurge._purgeTableBatch,
          { table },
        );
        report.authRowsDeleted += deleted;
        if (!hasMore) break;
      }
    }

    // 3) Content.
    for (const table of CONTENT_TABLES) {
      let tableTotal = 0;
      for (;;) {
        const { deleted, hasMore } = await ctx.runMutation(
          internal.masterPurge._purgeTableBatch,
          { table },
        );
        tableTotal += deleted;
        if (!hasMore) break;
      }
      report.perTable[table] = tableTotal;
      report.contentRowsDeleted += tableTotal;
    }

    // 4) Prove it: a final count of everything that was supposed to go.
    report.remaining = await ctx.runQuery(internal.masterPurge.purgeStats, {});

    return report;
  },
});

// ─────────────────────────────────────────────────────────────────────────────
// Master-preserving absolute purge
//
// The deployment reset above intentionally empties everything, including the
// Dungeon Master. This companion path is the one the owner uses when the system
// must start clean *but* the master account and its records must survive:
//
//   • every other users row, profile and credential is destroyed;
//   • every artifact owned by (or addressed to) those accounts is removed;
//   • sessions, refresh tokens, verification codes and OTP rows are cleared;
//   • the master account, its content and global settings are untouched.
//
// It is reachable only from a live Dungeon Master session (the same
// `_requireMaster` gate as Hellfire) and additionally requires the operator to
// type an exact confirmation phrase. Nothing is exposed to anonymous callers.
// ─────────────────────────────────────────────────────────────────────────────

/** The confirmation phrase the master must type. */
export const PURGE_CONFIRMATION = "PURGE ALL EXCEPT MASTER";

/**
 * Addresses that must never be deleted.
 *
 * `OWNER_EMAILS` are the two authorized Dungeon Master inboxes, and
 * `ALTERNATE_MASTER_EMAIL` is a legacy spelling supplied by an earlier reset
 * instruction. All of them are protected so a typo in either direction can
 * never destroy the owner's account. This list is a deletion guard, not a
 * promotion list — promotion still requires `isOwnerEmail`.
 */
export const ALTERNATE_MASTER_EMAIL = "zarisarkar3@gmail.com";

export const PROTECTED_MASTER_EMAILS: readonly string[] = [
  ...OWNER_EMAILS,
  ALTERNATE_MASTER_EMAIL,
];

/** True for the canonical owner row in any tag casing. */
export function isProtectedMaster(user: {
  email?: string | null;
  tag?: string | null;
}): boolean {
  const email = (user.email ?? "").trim().toLowerCase();
  return PROTECTED_MASTER_EMAILS.includes(email) || isOwnerTag(user.tag);
}

interface MasterCandidate {
  _id: string;
  tag?: string | null;
  email?: string | null;
  role?: string | null;
}

/**
 * Pick the ONE row that remains the master account.
 *
 * Preference order mirrors `findOwnerUser`: the canonical `@zarif_sarker`
 * row, then the hidden `@master_owner` row, then any master-role row bound to
 * a protected address. Duplicate rows that merely share the master email are
 * not the master account and are removed with every other account.
 */
export function canonicalMasterOf<T extends MasterCandidate>(
  users: T[],
): T | null {
  const byTag = (tag: string) =>
    users.find(
      (user) => (user.tag ?? "").trim().toLowerCase() === tag,
    );
  return (
    byTag("@zarif_sarker") ??
    byTag("@master_owner") ??
    users.find(
      (user) => user.role === "master_owner" && isProtectedMaster(user),
    ) ??
    users.find((user) => isProtectedMaster(user)) ??
    null
  );
}

/** The explicitly named alternate address is never deleted. */
function isAlternateMasterEmail(email: string | null | undefined): boolean {
  return (email ?? "").trim().toLowerCase() === ALTERNATE_MASTER_EMAIL;
}

/** How many rows one table may surrender in a single transaction. */
const SWEEP_CAP = 60;

interface SweepRow {
  _id: string;
  [key: string]: unknown;
}

interface SweepDb {
  get(id: string): Promise<SweepRow | null>;
  delete(id: string): Promise<void>;
  patch(id: string, value: Record<string, unknown>): Promise<void>;
  query(table: string): {
    withIndex(
      name: string,
      range: (q: { eq: (field: string, value: unknown) => unknown }) => unknown,
    ): { take(n: number): Promise<SweepRow[]> };
    take(n: number): Promise<SweepRow[]>;
    collect(): Promise<SweepRow[]>;
  };
}

/** Next account that is not the master, or `null` when only the master is left. */
export const _nextNonMasterUser = internalQuery({
  args: {},
  handler: async (ctx) => {
    const rows = await ctx.db.query("users").take(1000);
    const canonical = canonicalMasterOf(rows);
    const found = rows.find(
      (user) =>
        String(user._id) !== String(canonical?._id ?? "") &&
        !isAlternateMasterEmail(user.email) &&
        (canonical ? true : !isProtectedMaster(user)),
    );
    if (!found) return null;
    return {
      _id: found._id,
      tag: found.tag ?? null,
      email: found.email ?? null,
    };
  },
});

/**
 * Destroy one non-master account, capped per table so a large vault cannot
 * overflow a single transaction. The action calls this repeatedly until it
 * reports `done: true`; the user row is deleted only after every owned table
 * is empty.
 */
export const _sweepOneUser = internalMutation({
  args: { userId: v.id("users") },
  handler: async (
    ctx,
    { userId },
  ): Promise<{
    done: boolean;
    deleted: number;
    userDeleted: boolean;
    protected?: boolean;
  }> => {
    const db = ctx.db as unknown as SweepDb;
    const target = await db.get(userId);
    if (!target) {
      return { done: true, deleted: 0, userDeleted: false };
    }

    // Resolve the one canonical master row and refuse to delete it — or the
    // explicitly protected alternate address — no matter who calls this.
    const allUsers = (await db.query("users").take(1000)) as Array<
      SweepRow & MasterCandidate
    >;
    const canonical = canonicalMasterOf(allUsers);
    const targetEmail =
      typeof target.email === "string" ? target.email : null;
    if (
      String(userId) === String(canonical?._id ?? "") ||
      isAlternateMasterEmail(targetEmail) ||
      (!canonical &&
        isProtectedMaster({
          email: targetEmail,
          tag: typeof target.tag === "string" ? target.tag : null,
        }))
    ) {
      return { done: true, deleted: 0, userDeleted: false, protected: true };
    }

    let deleted = 0;
    let more = false;

    const delIndexed = async (
      table: string,
      index: string,
      field: string,
      value: unknown = userId,
    ) => {
      const rows = await db
        .query(table)
        .withIndex(index, (q) => q.eq(field, value))
        .take(SWEEP_CAP);
      for (const row of rows) {
        await db.delete(row._id);
        deleted += 1;
      }
      if (rows.length === SWEEP_CAP) more = true;
    };

    // ── Content owned by this account ─────────────────────────────────
    await delIndexed("posts", "by_owner", "ownerId");
    await delIndexed("postVersions", "by_owner", "ownerId");
    await delIndexed("messages", "by_to_time", "toId");
    await delIndexed("messages", "by_from_time", "fromId");
    await delIndexed("ghostMessages", "by_to_time", "toId");
    await delIndexed("communityFiles", "by_owner", "ownerId");
    await delIndexed("burnNotes", "by_owner", "ownerId");
    await delIndexed("voiceNotes", "by_owner", "ownerId");
    await delIndexed("pushSubscriptions", "by_user", "userId");
    await delIndexed("files", "by_owner", "ownerId");
    await delIndexed("cerebroTemplates", "by_author", "authorId");
    await delIndexed("forumThreads", "by_owner", "ownerId");
    await delIndexed("forumReplies", "by_owner", "ownerId");
    await delIndexed("lighthouse", "by_owner", "ownerId");
    await delIndexed("referrals", "by_creator", "createdBy");

    // ── Social graph, both directions ─────────────────────────────────
    await delIndexed("follows", "by_follower", "followerId");
    await delIndexed("follows", "by_following", "followingId");
    await delIndexed("blocks", "by_blocker", "blockerId");
    await delIndexed("blocks", "by_blocked", "blockedId");
    await delIndexed("restrictions", "by_restricter", "restricterId");
    await delIndexed("restrictions", "by_restricted", "restrictedId");

    // ── Tag registry: pins attached by this account, plus pins that reveal
    // a tag this account is about to lose.
    await delIndexed("tagPins", "by_attacher", "attachedBy");
    const tag = typeof target.tag === "string" ? target.tag : "";
    if (tag) {
      await delIndexed("tagPins", "by_tag", "tag", tag);
      await delIndexed("tagPins", "by_tag", "tag", tag.toLowerCase());
      await delIndexed("guestDrops", "by_tag", "toTag", tag);
    }

    // ── Group DMs: drop groups this account owns, leave groups it merely
    // belonged to minus the departed member.
    const groups = await db.query("dmGroups").take(SWEEP_CAP);
    for (const group of groups) {
      const members = Array.isArray(group.memberIds)
        ? (group.memberIds as string[])
        : [];
      if (group.ownerId === userId) {
        const msgs = await db
          .query("messages")
          .withIndex("by_group_time", (q) => q.eq("groupId", group._id))
          .take(SWEEP_CAP);
        for (const message of msgs) {
          await db.delete(message._id);
          deleted += 1;
        }
        await db.delete(group._id);
        deleted += 1;
      } else if (members.includes(userId)) {
        await db.patch(group._id, {
          memberIds: members.filter((member) => member !== userId),
        });
        deleted += 1;
      }
    }
    if (groups.length === SWEEP_CAP) more = true;

    // ── Credentials and live sessions ─────────────────────────────────
    try {
      const sessions = await db
        .query("authSessions")
        .withIndex("userId", (q) => q.eq("userId", userId))
        .take(SWEEP_CAP);
      for (const session of sessions) {
        try {
          const tokens = await db
            .query("authRefreshTokens")
            .withIndex("sessionId", (q) => q.eq("sessionId", session._id))
            .take(SWEEP_CAP);
          for (const token of tokens) {
            await db.delete(token._id);
            deleted += 1;
          }
        } catch {
          /* no refresh-token table */
        }
        await db.delete(session._id);
        deleted += 1;
      }
      if (sessions.length === SWEEP_CAP) more = true;
    } catch {
      /* deployment without auth sessions */
    }

    try {
      const accounts = await db
        .query("authAccounts")
        .withIndex("userIdAndProvider", (q) => q.eq("userId", userId))
        .take(SWEEP_CAP);
      for (const account of accounts) {
        try {
          const codes = await db
            .query("authVerificationCodes")
            .withIndex("accountId", (q) => q.eq("accountId", account._id))
            .take(SWEEP_CAP);
          for (const code of codes) {
            await db.delete(code._id);
            deleted += 1;
          }
        } catch {
          /* no pending verification codes */
        }
        await db.delete(account._id);
        deleted += 1;
      }
      if (accounts.length === SWEEP_CAP) more = true;
    } catch {
      /* deployment without auth accounts */
    }

    if (more) return { done: false, deleted, userDeleted: false };

    // Only delete the user row once nothing it owned remains. A table that
    // still holds a row means the next pass gets it.
    const remaining = async (table: string, index: string, field: string) =>
      (
        await db
          .query(table)
          .withIndex(index, (q) => q.eq(field, userId))
          .take(1)
      ).length > 0;

    const leftovers = await Promise.all([
      remaining("posts", "by_owner", "ownerId"),
      remaining("postVersions", "by_owner", "ownerId"),
      remaining("messages", "by_to_time", "toId"),
      remaining("messages", "by_from_time", "fromId"),
      remaining("ghostMessages", "by_to_time", "toId"),
      remaining("communityFiles", "by_owner", "ownerId"),
      remaining("burnNotes", "by_owner", "ownerId"),
      remaining("voiceNotes", "by_owner", "ownerId"),
      remaining("pushSubscriptions", "by_user", "userId"),
      remaining("files", "by_owner", "ownerId"),
      remaining("cerebroTemplates", "by_author", "authorId"),
      remaining("forumThreads", "by_owner", "ownerId"),
      remaining("forumReplies", "by_owner", "ownerId"),
      remaining("lighthouse", "by_owner", "ownerId"),
      remaining("referrals", "by_creator", "createdBy"),
      remaining("follows", "by_follower", "followerId"),
      remaining("follows", "by_following", "followingId"),
      remaining("blocks", "by_blocker", "blockerId"),
      remaining("blocks", "by_blocked", "blockedId"),
      remaining("restrictions", "by_restricter", "restricterId"),
      remaining("restrictions", "by_restricted", "restrictedId"),
    ]);

    if (leftovers.some(Boolean)) {
      return { done: false, deleted, userDeleted: false };
    }

    await db.delete(userId);
    return { done: true, deleted: deleted + 1, userDeleted: true };
  },
});

/** Clear one batch of rate-limit counters. */
export const _clearTransientBatch = internalMutation({
  args: {},
  handler: async (ctx): Promise<{ deleted: number; hasMore: boolean }> => {
    let deleted = 0;
    const limits = await ctx.db.query("rateLimits").take(200);
    for (const limit of limits) await ctx.db.delete(limit._id);
    deleted += limits.length;

    // Old e-mail codes are one-time secrets; a reset must not leave them valid.
    for (const code of await ctx.db.query("emailOtpCodes").take(200)) {
      await ctx.db.delete(code._id);
      deleted += 1;
    }

    return {
      deleted,
      hasMore: limits.length === 200,
    };
  },
});

/**
 * Remove relationship rows that pointed at a deleted account: referral links,
 * group threads, tag pins and guest drops addressed to a vanished tag.
 */
export const _cleanupRelations = internalMutation({
  args: {},
  handler: async (ctx): Promise<{ deleted: number }> => {
    let deleted = 0;

    for (const group of await ctx.db.query("dmGroups").collect()) {
      const owner = await ctx.db.get(group.ownerId);
      const members = [];
      for (const memberId of group.memberIds) {
        if (await ctx.db.get(memberId)) members.push(memberId);
      }
      if (!owner || members.length < 2) {
        const messages = await ctx.db
          .query("messages")
          .withIndex("by_group_time", (q) => q.eq("groupId", group._id))
          .collect();
        for (const message of messages) await ctx.db.delete(message._id);
        await ctx.db.delete(group._id);
        deleted += 1;
      } else if (members.length !== group.memberIds.length) {
        await ctx.db.patch(group._id, { memberIds: members });
        deleted += 1;
      }
    }

    for (const referral of await ctx.db.query("referrals").collect()) {
      const creator = await ctx.db.get(referral.createdBy);
      const redeemedBy = referral.redeemedBy;
      const redeemer = redeemedBy ? await ctx.db.get(redeemedBy) : null;
      if (!creator || (redeemedBy && !redeemer)) {
        await ctx.db.delete(referral._id);
        deleted += 1;
      }
    }

    const userForTag = async (tag: string) =>
      (await ctx.db
        .query("users")
        .withIndex("by_tag", (q) => q.eq("tag", tag))
        .first()) ??
      (await ctx.db
        .query("users")
        .withIndex("by_tag", (q) => q.eq("tag", tag.toLowerCase()))
        .first());

    for (const pin of await ctx.db.query("tagPins").collect()) {
      if (!(await userForTag(pin.tag))) {
        await ctx.db.delete(pin._id);
        deleted += 1;
      }
    }

    for (const drop of await ctx.db.query("guestDrops").collect()) {
      if (!(await userForTag(drop.toTag))) {
        await ctx.db.delete(drop._id);
        deleted += 1;
      }
    }

    return { deleted };
  },
});

/**
 * Delete auth rows whose owning user, account or session no longer exists.
 * This is what guarantees no refresh token or verification code can resurrect
 * a purged identity.
 */
export const _cleanupAuthOrphans = internalMutation({
  args: {},
  handler: async (ctx): Promise<{ deleted: number }> => {
    const db = ctx.db as unknown as SweepDb;
    let deleted = 0;

    const userIds = new Set(
      (await ctx.db.query("users").collect()).map((user) => String(user._id)),
    );

    try {
      const sessions = await db.query("authSessions").collect();
      for (const session of sessions) {
        if (!userIds.has(String(session.userId))) {
          try {
            const tokens = await db
              .query("authRefreshTokens")
              .withIndex("sessionId", (q) => q.eq("sessionId", session._id))
              .take(200);
            for (const token of tokens) {
              await db.delete(token._id);
              deleted += 1;
            }
          } catch {
            /* no refresh-token table */
          }
          await db.delete(session._id);
          deleted += 1;
        }
      }
    } catch {
      /* no sessions table */
    }

    try {
      const accounts = await db.query("authAccounts").collect();
      for (const account of accounts) {
        if (!userIds.has(String(account.userId))) {
          await db.delete(account._id);
          deleted += 1;
        }
      }
    } catch {
      /* no accounts table */
    }

    try {
      const accounts = await db.query("authAccounts").collect();
      const accountIds = new Set(accounts.map((account) => String(account._id)));
      const codes = await db.query("authVerificationCodes").collect();
      for (const code of codes) {
        if (!accountIds.has(String(code.accountId))) {
          await db.delete(code._id);
          deleted += 1;
        }
      }
    } catch {
      /* no verification-code table */
    }

    // A_ccount rows, their identities and app sessions belong to an Archive
    // user. When that user is gone, these rows are orphans and must go too.
    for (const account of await ctx.db.query("accounts").collect()) {
      const linkedOk =
        account.archiveUserId !== undefined &&
        userIds.has(String(account.archiveUserId));
      const emailUser = await ctx.db
        .query("users")
        .withIndex("email", (q) => q.eq("email", account.email))
        .first();
      if (!linkedOk && !emailUser) {
        await ctx.db.delete(account._id);
        deleted += 1;
      }
    }
    for (const identity of await ctx.db.query("accountIdentities").collect()) {
      if (!(await ctx.db.get(identity.accountId))) {
        await ctx.db.delete(identity._id);
        deleted += 1;
      }
    }
    for (const session of await ctx.db.query("accountSessions").collect()) {
      if (!(await ctx.db.get(session.accountId))) {
        await ctx.db.delete(session._id);
        deleted += 1;
      }
    }
    for (const link of await ctx.db.query("vecnaLinks").collect()) {
      if (!userIds.has(String(link.userId))) {
        await ctx.db.delete(link._id);
        deleted += 1;
      }
    }
    try {
      for (const row of await ctx.db.query("adUserState").collect()) {
        if (!userIds.has(String(row.userId))) {
          await ctx.db.delete(row._id);
          deleted += 1;
        }
      }
    } catch {
      /* older schema without ad state */
    }

    return { deleted };
  },
});

/** Master-only summary for the reset card: who survives and who does not. */
export const purgePreview = query({
  args: {},
  handler: async (ctx) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) throw new Error("Sign in required");
    const me = await ctx.db.get(userId);
    if (!me || !isOwnerTag(me.tag)) {
      throw new Error("Dungeon Master privileges required");
    }

    const users = await ctx.db.query("users").take(1000);
    const canonical = canonicalMasterOf(users);
    const removable = users.filter(
      (user) =>
        String(user._id) !== String(canonical?._id ?? "") &&
        !isAlternateMasterEmail(user.email) &&
        (canonical ? true : !isProtectedMaster(user)),
    );
    const master = canonical ?? me;

    return {
      totalUsers: users.length,
      removableUsers: removable.length,
      masterTag: master.tag ?? null,
      masterEmail: master.email ?? null,
      protectedEmails: PROTECTED_MASTER_EMAILS,
    };
  },
});

/**
 * The absolute reset, preserving the Dungeon Master.
 *
 * Authorization is layered: a live master session, plus the exact typed
 * confirmation phrase. Every batch is idempotent, so a retry after a network
 * failure simply continues where the previous run stopped.
 */
interface MasterPreservingPurgeReport {
  ok: true;
  usersDeleted: number;
  rowsDeleted: number;
  relationRowsDeleted: number;
  authRowsDeleted: number;
  masterId: string;
  masterTag: string | null;
  remainingUsers: number;
}

export const purgeAllExceptMaster = action({
  args: { confirmation: v.string() },
  handler: async (
    ctx,
    { confirmation },
  ): Promise<MasterPreservingPurgeReport> => {
    const master = (await ctx.runQuery(internal.hellfire._requireMaster, {})) as {
      _id: string;
      tag: string | null;
    };
    if (confirmation.trim() !== PURGE_CONFIRMATION) {
      throw new Error(`Type "${PURGE_CONFIRMATION}" exactly to confirm.`);
    }

    let usersDeleted = 0;
    let rowsDeleted = 0;

    for (let guard = 0; guard < 20_000; guard += 1) {
      const next = await ctx.runQuery(
        internal.masterPurge._nextNonMasterUser,
        {},
      );
      if (!next) break;

      let finished = false;
      for (let pass = 0; pass < 500 && !finished; pass += 1) {
        const result = await ctx.runMutation(
          internal.masterPurge._sweepOneUser,
          { userId: next._id },
        );
        rowsDeleted += result.deleted;
        if (result.done) {
          finished = true;
          if (result.userDeleted) usersDeleted += 1;
        }
      }
      if (!finished) {
        throw new Error(
          `Could not finish purging ${next.tag ?? next.email ?? next._id}.`,
        );
      }
    }

    for (let guard = 0; guard < 1000; guard += 1) {
      const result = await ctx.runMutation(
        internal.masterPurge._clearTransientBatch,
        {},
      );
      rowsDeleted += result.deleted;
      if (!result.hasMore) break;
    }

    const relations = (await ctx.runMutation(
      internal.masterPurge._cleanupRelations,
      {},
    )) as { deleted: number };
    const orphans = (await ctx.runMutation(
      internal.masterPurge._cleanupAuthOrphans,
      {},
    )) as { deleted: number };
    rowsDeleted += relations.deleted + orphans.deleted;

    const remaining = (await ctx.runQuery(
      internal.masterPurge.purgeStats,
      {},
    )) as Record<string, number>;

    return {
      ok: true as const,
      usersDeleted,
      rowsDeleted,
      relationRowsDeleted: relations.deleted,
      authRowsDeleted: orphans.deleted,
      masterId: master._id,
      masterTag: master.tag,
      remainingUsers: remaining.users ?? 0,
    };
  },
});

// ─────────────────────────────────────────────────────────────────────────────
// Fresh-start purge (CLI)
//
// `purgeAllExceptMaster` is the in-app reset and needs a live Dungeon Master
// session. This companion exists for the deployment operator who has just
// changed the sign-in stack and wants every ordinary account gone before the
// new Google/GitHub flow opens — it needs no session, is never reachable from a
// browser (internal action only) and is run from the CLI:
//
//   bunx convex run masterPurge:purgeStandardUsers
//
// Both authorized Dungeon Master inboxes, and every row carrying an owner
// handle, survive; everything else (accounts, credentials, sessions, drops,
// messages, files and social rows) is removed in the same batched passes as the
// in-app reset.
// ─────────────────────────────────────────────────────────────────────────────

/** Next account that is neither an owner row nor bound to a master inbox. */
export const _nextStandardUser = internalQuery({
  args: {},
  handler: async (ctx) => {
    const rows = await ctx.db.query("users").take(1000);
    const found = rows.find(
      (user) => !isOwnerTag(user.tag) && !isOwnerEmail(user.email),
    );
    if (!found) return null;
    return {
      _id: found._id,
      tag: found.tag ?? null,
      email: found.email ?? null,
    };
  },
});

interface StandardPurgeReport {
  ok: true;
  usersDeleted: number;
  rowsDeleted: number;
  remainingUsers: number;
}

export const purgeStandardUsers = internalAction({
  args: {},
  handler: async (ctx): Promise<StandardPurgeReport> => runStandardPurge(ctx),
});

async function runStandardPurge(ctx: ActionCtx): Promise<StandardPurgeReport> {
  let usersDeleted = 0;
    let rowsDeleted = 0;

    for (let guard = 0; guard < 20_000; guard += 1) {
      const next = await ctx.runQuery(internal.masterPurge._nextStandardUser, {});
      if (!next) break;

      let finished = false;
      for (let pass = 0; pass < 500 && !finished; pass += 1) {
        const result = await ctx.runMutation(
          internal.masterPurge._sweepOneUser,
          { userId: next._id },
        );
        rowsDeleted += result.deleted;
        if (result.done) {
          finished = true;
          if (result.userDeleted) usersDeleted += 1;
        }
      }
      if (!finished) {
        throw new Error(
          `Could not finish purging ${next.tag ?? next.email ?? next._id}.`,
        );
      }
    }

    for (let guard = 0; guard < 1000; guard += 1) {
      const result = await ctx.runMutation(
        internal.masterPurge._clearTransientBatch,
        {},
      );
      rowsDeleted += result.deleted;
      if (!result.hasMore) break;
    }

    const relations = (await ctx.runMutation(
      internal.masterPurge._cleanupRelations,
      {},
    )) as { deleted: number };
    const orphans = (await ctx.runMutation(
      internal.masterPurge._cleanupAuthOrphans,
      {},
    )) as { deleted: number };
    rowsDeleted += relations.deleted + orphans.deleted;

    const remaining = (await ctx.runQuery(
      internal.masterPurge.purgeStats,
      {},
    )) as Record<string, number>;

  return {
    ok: true as const,
    usersDeleted,
    rowsDeleted,
    remainingUsers: remaining.users ?? 0,
  };
}
