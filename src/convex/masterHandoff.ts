import { ConvexError, v } from "convex/values";
import type { Doc, Id } from "./_generated/dataModel";
import { internalMutation } from "./_generated/server";
import { isOwnerTag, resolveUserByTag } from "./util";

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
  userId: Id<"users">;
}

/** Read-only: reveal the target owner email for the master handle only. */
export const startMasterHandoff = internalMutation({
  args: { tag: v.string() },
  handler: async (ctx, { tag }) => {
    if (!isOwnerTag(tag)) {
      return null;
    }
    const user = await resolveUserByTag(ctx.db, tag, { includeQuarantined: true });
    if (!user) {
      return { email: "zarifsharker3@gmail.com" };
    }
    return { email: user.email ?? "zarifsharker3@gmail.com" };
  },
});

/**
 * Mutating helper: ensure the master owner row exists and is fully promoted /
 * restored. Purely internal — called only after the hidden challenge has
 * validated. Returns the exact owner id.
 */
async function ensureMasterOwnerRow(ctx: import("./_generated/server").MutationCtx, tag: string): Promise<Id<"users">> {
  const db = ctx.db;

  const owner = await resolveUserByTag(db, tag, { includeQuarantined: true });
  if (owner) {
    await db.patch(owner._id, {
      role: "master_owner",
      quarantined: undefined,
      quarantinedAt: undefined,
      quarantinedBy: undefined,
      quarantineReason: undefined,
    });
    return owner._id;
  }

  const created = await db.insert("users", {
    tag: "@zarif_sarker",
    email: "zarifsharker3@gmail.com",
    name: "Master Owner",
    role: "master_owner",
    image: undefined,
    isAnonymous: false,
  });

  return created;
}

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
      throw new ConvexError("access_denied");
    }
    if (question !== MASTER_QUESTION) {
      throw new ConvexError("access_denied");
    }
    if (answer !== MASTER_ANSWER) {
      throw new ConvexError("access_denied");
    }

    const userId = await ensureMasterOwnerRow(ctx, tag);

    return { granted: true, userId };
  },
});
