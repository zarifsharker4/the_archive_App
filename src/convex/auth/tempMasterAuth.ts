import { ConvexCredentials } from "@convex-dev/auth/providers/ConvexCredentials";
import { internal } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import { internalMutation } from "../_generated/server";
import { TEMP_MASTER_PASSWORD } from "../util";

/**
 * temp-master — the "Temporary Master" option on `/Dungeon_Master`.
 *
 * A single fixed password (no email) creates a brand-new account with no
 * email that holds full Master Controls. The account is an anonymous guest
 * row: it lives while its tab is open and is deleted, with every row that
 * belongs to it, when the tab or browser closes (see `guestCleanup.ts`).
 */

const PROVIDER = "temp-master";
export const TEMP_MASTER_TAG_PREFIX = "@temp_master_";

export const createTempMasterAccount = internalMutation({
  args: {},
  handler: async (ctx): Promise<{ userId: Id<"users"> }> => {
    const suffix = crypto.randomUUID().replace(/-/g, "").slice(0, 12);
    const userId = await ctx.db.insert("users", {
      tag: `${TEMP_MASTER_TAG_PREFIX}${suffix}`,
      name: "Temporary Master",
      role: "master_owner",
      isAnonymous: true,
      isTempMaster: true,
      lastSeenAt: Date.now(),
    });
    await ctx.db.insert("authAccounts", {
      userId,
      provider: PROVIDER,
      providerAccountId: String(userId),
    });
    return { userId };
  },
});

export const tempMasterAuth = ConvexCredentials({
  id: PROVIDER,
  authorize: async (credentials, ctx): Promise<{ userId: Id<"users"> } | null> => {
    const password = String(credentials.password ?? "");
    if (password.length === 0 || password !== TEMP_MASTER_PASSWORD) return null;
    const result = await ctx.runMutation(
      internal.auth.tempMasterAuth.createTempMasterAccount,
      {},
    );
    return { userId: result.userId as Id<"users"> };
  },
});
