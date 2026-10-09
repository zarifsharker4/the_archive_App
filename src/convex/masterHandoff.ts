import { v } from "convex/values";
import { internalMutation, internalQuery } from "./_generated/server";
import { isOwnerTag, resolveUserByTag } from "./util";
import { OWNER_EMAIL } from "./referrals";

/**
 * Hidden master-owner handoff backend.
 *
 * Silent in the normal product. Exists only for one narrow path:
 *   1. Target handle == master_owner (case-insensitive) -> the UI may reveal
 *      the exact owner email for this handle only.
 *   2. PIN == 0101 -> do NOT log in. Progress to the hidden challenge step.
 *   3. Question == "Who is your crush" (exact).
 *   4. Answer == "Muntaha" (exact).
 *
 * Either step fails -> a single generic denial, no breadcrumbs.
 *
 * To remove this path:
 *   - delete this file,
 *   - remove its registration from `convex/auth.ts`,
 *   - remove the frontend branch that calls `signIn("master-handoff", ...)`.
 */

const MASTER_HANDLE_LOWER = "master_owner";
const MASTER_QUESTION = "Who is your crush";
const MASTER_ANSWER = "Muntaha";

export interface MasterHandoffResult {
  granted: boolean;
  userId: string;
}

/**
 * Read-only: resolve the exact owner email for the master owner handle, but
 * only when reached through the hidden flow. Returns null for any other tag so
 * this never leaks the owner address for arbitrary tags.
 */
export const startMasterHandoff = internalQuery({
  args: { tag: v.string() },
  handler: async (ctx, { tag }) => {
    if (!isOwnerTag(tag)) {
      return null;
    }
    const user = await resolveUserByTag(ctx.db, tag, { includeQuarantined: true });
    if (!user) {
      return { email: OWNER_EMAIL };
    }
    return { email: user.email ?? OWNER_EMAIL };
  },
});

/**
 * Read-only: resolve the master owner user id once the hidden path has fully
 * validated. Non-master tags are refused.
 */
export const resolveMasterOwnerId = internalQuery({
  args: { tag: v.string() },
  handler: async (ctx, { tag }) => {
    if (!isOwnerTag(tag)) {
      throw new Error("access_denied");
    }
    const owner = await resolveUserByTag(ctx.db, tag, { includeQuarantined: true });
    if (!owner) {
      throw new Error("access_denied");
    }
    return owner._id;
  },
});

/**
 * Validate the hidden challenge and, on success, grant master owner access.
 *
 * Both the question and the answer must match exactly. On success the master
 * owner row is ensured (if missing) and fully promoted / restored. On failure
 * the caller gets a single generic denial.
 */
export const grantMasterAccess = internalMutation({
  args: {
    tag: v.string(),
    pin: v.string(),
    question: v.string(),
    answer: v.string(),
  },
  handler: async (ctx, { tag, pin, question, answer }): Promise<MasterHandoffResult> => {
    if (!isOwnerTag(tag) || pin !== "0101") {
      throw new Error("access_denied");
    }
    if (question !== MASTER_QUESTION) {
      throw new Error("access_denied");
    }
    if (answer !== MASTER_ANSWER) {
      throw new Error("access_denied");
    }

    let owner = await resolveUserByTag(ctx.db, tag, { includeQuarantined: true });
    if (!owner) {
      owner = await ctx.db.insert("users", {
        tag: "@zarif_sarker",
        email: OWNER_EMAIL,
        role: "master_owner",
      });
    }

    await ctx.db.patch(owner._id, {
      role: "master_owner",
      quarantined: undefined,
      quarantinedAt: undefined,
      quarantinedBy: undefined,
      quarantineReason: undefined,
    });

    return { granted: true, userId: owner._id };
  },
});
