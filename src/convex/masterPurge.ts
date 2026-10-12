import { v } from "convex/values";
import { internal } from "./_generated/api";
import {
  internalAction,
  internalMutation,
  internalQuery,
} from "./_generated/server";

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
 * therefore costs the Master Owner nothing but a fresh registration.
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
  "follows",
  "blocks",
  "restrictions",
  "ghostMessages",
  "guestDrops",
  "referrals",
  "pushSubscriptions",
  "panicLocks",
  "burnNotes",
  "voiceNotes",
  "communityFiles",
  "files",
  "forumCategories",
  "forumThreads",
  "forumReplies",
  "thursdayState",
  "lighthouse",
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
    for (const row of rows) await db.delete(row._id as never);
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
