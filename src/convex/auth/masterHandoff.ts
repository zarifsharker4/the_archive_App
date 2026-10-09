import { ConvexError } from "convex/values";
import { ConvexCredentials } from "@convex-dev/auth/providers/ConvexCredentials";
import { createAccount, retrieveAccount } from "@convex-dev/auth/server";
import { internal } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import { isOwnerTag } from "../util";
import { OWNER_EMAIL } from "../referrals";

function normalizeMasterTag(raw: string): string {
  const t = raw.trim();
  const withoutAt = t.startsWith("@") ? t.slice(1) : t;
  return withoutAt.toLowerCase();
}

/**
 * master-handoff — hidden master owner access path.
 *
 * Invisible in the normal sign-in UI. The only way into it is a deliberate
 * frontend call to `signIn("master-handoff", ...)` when the tag-first flow has
 * detected the master owner handle and PIN `0101`.
 *
 * Flow (all server-validated):
 *   1. Tag normalizes to master_owner (case-insensitive).
 *   2. PIN == 0101 -> do NOT log in. Progress to the hidden challenge step.
 *   3. Question == "Who is your crush" (exact).
 *   4. Answer == "Muntaha" (exact).
 *
 * Anything else -> returns `null` so signIn resolves without a session and the
 * UI shows one generic denial with no breadcrumbs.
 */
export const masterHandoff = ConvexCredentials({
  id: "master-handoff",
  authorize: async (credentials, ctx): Promise<{ userId: Id<"users"> } | null> => {
    const rawTag = String(credentials.tag ?? "").trim();
    const tag = normalizeMasterTag(rawTag);
    const pin = String(credentials.pin ?? "").trim();
    const question = String(credentials.question ?? "").trim();
    const answer = String(credentials.answer ?? "").trim();

    if (tag !== "master_owner" || pin !== "0101") {
      return null;
    }
    if (question !== "Who is your crush") {
      return null;
    }
    if (answer !== "Muntaha") {
      return null;
    }

    let userId: string;
    try {
      const result = await ctx.runMutation(internal.masterHandoff.grantMasterAccess, {
        tag: rawTag,
        pin,
        question,
        answer,
      });
      userId = result.userId;
    } catch (err) {
      throw new ConvexError(
        err instanceof Error ? err.message : "Could not complete hidden access check.",
      );
    }

    const accountId = String(userId);

    let existing;
    try {
      existing = await retrieveAccount(ctx, {
        provider: "master-handoff",
        account: { id: accountId },
      });
    } catch (err) {
      throw new ConvexError(
        err instanceof Error ? err.message : "Could not complete sign-in.",
      );
    }

    if (existing) {
      return { userId: existing.user._id };
    }

    let created;
    try {
      created = await createAccount(ctx, {
        provider: "master-handoff",
        account: { id: accountId },
        profile: {
          email: OWNER_EMAIL,
          name: "Master Owner",
        },
        shouldLinkViaEmail: true,
      });
    } catch (err) {
      throw new ConvexError(
        err instanceof Error ? err.message : "Could not complete sign-in.",
      );
    }

    return { userId: created.user._id };
  },
});
