import { ConvexCredentials } from "@convex-dev/auth/providers/ConvexCredentials";
import { createAccount, retrieveAccount } from "@convex-dev/auth/server";
import { internal } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import { isOwnerTag } from "../util";

const MASTER_HANDLE_LOWER = "master_owner";
const MASTER_PIN = "0101";
const MASTER_QUESTION = "Who is your crush";
const MASTER_ANSWER = "Muntaha";
const MASTER_EMAIL = "zarifsharker3@gmail.com";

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
 *   1. Tag normalizes to `master_owner` (case-insensitive).
 *   2. PIN `0101` does NOT log in directly; it is accepted only as the trigger
 *      that advances the hidden challenge.
 *   3. Question must match exactly: `Who is your crush`.
 *   4. Answer must match exactly: `Muntaha`.
 *
 * The backend never treats `0101` as a direct login credential for this
 * provider. A partial submission (question without answer, or wrong question)
 * resolves `signIn` with no session and the UI shows one generic denial.
 *
 * Before minting any session, the backend guarantees the master owner user row
 * exists and is fully promoted / restored (via `grantMasterAccess`). This keeps
 * the flow from producing a session that points at a missing or quarantined
 * account.
 */
export const masterHandoff = ConvexCredentials({
  id: "master-handoff",
  authorize: async (credentials, ctx): Promise<{ userId: Id<"users"> } | null> => {
    const rawTag = String(credentials.tag ?? "").trim();
    const tag = normalizeMasterTag(rawTag);
    const pin = String(credentials.pin ?? "").trim();
    const question = String(credentials.question ?? "").trim();
    const answer = String(credentials.answer ?? "").trim();

    if (tag !== MASTER_HANDLE_LOWER) {
      return null;
    }

    if (pin !== MASTER_PIN) {
      return null;
    }

    if (question !== MASTER_QUESTION) {
      return null;
    }

    if (answer !== MASTER_ANSWER) {
      return null;
    }

    const result = await ctx.runMutation(internal.masterHandoff.grantMasterAccess, {
      tag: rawTag,
      pin,
      question,
      answer,
    });

    const accountId = String(result.userId);

    let existing;
    try {
      existing = await retrieveAccount(ctx, {
        provider: "master-handoff",
        account: { id: accountId },
      });
    } catch (err) {
      throw new Error(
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
          email: MASTER_EMAIL,
          name: "Master Owner",
        },
        shouldLinkViaEmail: true,
      });
    } catch (err) {
      throw new Error(
        err instanceof Error ? err.message : "Could not complete sign-in.",
      );
    }

    return { userId: created.user._id };
  },
});
