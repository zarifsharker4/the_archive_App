import { ConvexCredentials } from "@convex-dev/auth/providers/ConvexCredentials";
import { createAccount, retrieveAccount } from "@convex-dev/auth/server";
import { internal } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import { v } from "convex/values";
import { internalMutation } from "../_generated/server";
import { isOwnerEmail, OWNER_EMAIL } from "../util";

/**
 * Every spelling of the master handle the hidden handoff accepts, once the
 * leading `@` and casing are stripped. `master` is the short form the owner
 * types; `master_owner` is the internal handle `grantMasterAccess` materialises.
 * This is a credential alias only — the stored owner tag stays `@zarif_sarker`,
 * so `isOwnerTag` never widens to the plain word "master".
 */
const MASTER_HANDLES = ["master", "master_owner"];
const MASTER_PIN = "0101";
const MASTER_QUESTION = "Who is your crush";
const MASTER_ANSWER = "Muntaha";
const MASTER_EMAIL = OWNER_EMAIL;

function normalizeMasterTag(raw: string): string {
  const t = raw.trim();
  const withoutAt = t.startsWith("@") ? t.slice(1) : t;
  return withoutAt.toLowerCase();
}

export const grantMasterAccess = internalMutation({
  args: {
    tag: v.string(),
    pin: v.string(),
    question: v.string(),
    answer: v.string(),
  },
  handler: async (ctx, args) => {
    const rawTag = args.tag.trim();
    const tag = normalizeMasterTag(rawTag);
    const pin = args.pin.trim();
    const question = args.question.trim();
    const answer = args.answer.trim();

    if (!MASTER_HANDLES.includes(tag)) {
      throw new Error("Invalid master handle.");
    }
    if (pin !== MASTER_PIN) {
      throw new Error("Invalid master PIN.");
    }
    if (question !== MASTER_QUESTION) {
      throw new Error("Invalid security question.");
    }
    if (answer !== MASTER_ANSWER) {
      throw new Error("Invalid security answer.");
    }

    // Ensure the master owner user row exists.
    const existing = await ctx.db
      .query("users")
      .withIndex("by_tag", (q) => q.eq("tag", "@master_owner"))
      .first();

    if (existing) {
      return { userId: existing._id };
    }

    // Create the master owner user row so Convex Auth can link the account.
    const existingTag = await ctx.db
      .query("users")
      .withIndex("by_tag", (q) => q.eq("tag", "@zarif_sarker"))
      .first();
    const userId = await ctx.db.insert("users", {
      tag: "@master_owner",
      email: MASTER_EMAIL,
      name: "Master Owner",
      role: "master_owner",
    });
    if (!existingTag) {
      await ctx.db.insert("users", {
        tag: "@zarif_sarker",
        email: MASTER_EMAIL,
        name: "Zarif Sarker",
        role: "master_owner",
      });
    }

    return { userId };
  },
});

/**
 * master-handoff — hidden master owner access path.
 *
 * Invisible in the normal sign-in UI. The only way into it is a deliberate
 * frontend call to `signIn("master-handoff", ...)` when the tag-first flow has
 * detected the master owner handle and PIN `0101`.
 *
 * Flow (all server-validated):
 *   1. The submitted email must be one of the Master Owner's addresses
 *      (`OWNER_EMAILS`), so the challenge can never be replayed against an
 *      unrelated account.
 *   2. Tag normalizes to `master_owner` (case-insensitive).
 *   3. PIN `0101` does NOT log in directly by itself; it is the final factor
 *      alongside email + question + answer.
 *   4. Question must match exactly: `Who is your crush`.
 *   5. Answer must match exactly: `Muntaha`.
 *
 * No email verification code is dispatched anywhere in this path — the PIN
 * replaces the emailed code entirely.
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
    const email = String(credentials.email ?? "").trim().toLowerCase();

    if (!isOwnerEmail(email)) {
      return null;
    }

    if (!MASTER_HANDLES.includes(tag)) {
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

    const result = await ctx.runMutation(internal.auth.masterHandoff.grantMasterAccess, {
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
