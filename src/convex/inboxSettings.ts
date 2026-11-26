import { getAuthUserId } from "@convex-dev/auth/server";
import { v } from "convex/values";
import type { Id } from "./_generated/dataModel";
import { mutation, query, type MutationCtx, type QueryCtx } from "./_generated/server";

/**
 * NINA PROJECT / GHOST INBOX — persistent inbox settings.
 *
 * The module ships with sensible defaults and stores only what the receiver
 * changes. Keeping the row in Convex (instead of localStorage) means the
 * controls behave identically for a standard signed-in account, an account that
 * arrived through a cross-host session hand-off, and a session guarded by
 * Single Session Mode: re-opening the app on any device reads the same values.
 *
 * Guest sessions never see an inbox, so `get` answers with the defaults for
 * them rather than failing — a guest who later converts keeps the defaults
 * until they change something.
 */

export type InboxSettingsValues = {
  acceptAnonymous: boolean;
  notifyOnMessage: boolean;
  autoMarkRead: boolean;
  hideSeen: boolean;
};

/** The shipped defaults, also used when no row has been written yet. */
export const DEFAULT_INBOX_SETTINGS: InboxSettingsValues = {
  acceptAnonymous: true,
  notifyOnMessage: true,
  autoMarkRead: false,
  hideSeen: false,
};

async function currentUserId(ctx: {
  auth: unknown;
}): Promise<Awaited<ReturnType<typeof getAuthUserId>> | null> {
  try {
    return await getAuthUserId(ctx as never);
  } catch {
    return null;
  }
}

export const get = query({
  args: {},
  handler: async (ctx): Promise<InboxSettingsValues & { persisted: boolean }> => {
    const userId = await currentUserId(ctx);
    if (!userId) return { ...DEFAULT_INBOX_SETTINGS, persisted: false };

    const row = await ctx.db
      .query("inboxSettings")
      .withIndex("by_user", (q) => q.eq("userId", userId))
      .unique();

    if (!row) return { ...DEFAULT_INBOX_SETTINGS, persisted: false };

    return {
      acceptAnonymous: row.acceptAnonymous,
      notifyOnMessage: row.notifyOnMessage,
      autoMarkRead: row.autoMarkRead,
      hideSeen: row.hideSeen,
      persisted: true,
    };
  },
});

export const save = mutation({
  args: {
    acceptAnonymous: v.optional(v.boolean()),
    notifyOnMessage: v.optional(v.boolean()),
    autoMarkRead: v.optional(v.boolean()),
    hideSeen: v.optional(v.boolean()),
  },
  handler: async (ctx, args): Promise<InboxSettingsValues> => {
    const userId = await currentUserId(ctx);
    if (!userId) {
      throw new Error("Sign in to save your inbox settings.");
    }

    const row = await ctx.db
      .query("inboxSettings")
      .withIndex("by_user", (q) => q.eq("userId", userId))
      .unique();

    const next: InboxSettingsValues = {
      acceptAnonymous:
        args.acceptAnonymous ?? row?.acceptAnonymous ?? DEFAULT_INBOX_SETTINGS.acceptAnonymous,
      notifyOnMessage:
        args.notifyOnMessage ?? row?.notifyOnMessage ?? DEFAULT_INBOX_SETTINGS.notifyOnMessage,
      autoMarkRead:
        args.autoMarkRead ?? row?.autoMarkRead ?? DEFAULT_INBOX_SETTINGS.autoMarkRead,
      hideSeen: args.hideSeen ?? row?.hideSeen ?? DEFAULT_INBOX_SETTINGS.hideSeen,
    };

    const now = Date.now();
    if (row) {
      await ctx.db.patch(row._id, { ...next, updatedAt: now });
    } else {
      await ctx.db.insert("inboxSettings", {
        userId,
        ...next,
        createdAt: now,
        updatedAt: now,
      });
    }

    return next;
  },
});

/**
 * Receiver-side check used by `ghost.send` before a drop is stored.
 *
 * Missing settings mean "accept" — the module is usable the moment an account
 * exists, and turning anonymous delivery off is the only way to refuse it.
 */
export async function acceptsAnonymousDrops(
  ctx: MutationCtx | QueryCtx,
  userId: Id<"users">,
): Promise<boolean> {
  const row = await ctx.db
    .query("inboxSettings")
    .withIndex("by_user", (q) => q.eq("userId", userId))
    .unique();
  return row ? row.acceptAnonymous : true;
}
