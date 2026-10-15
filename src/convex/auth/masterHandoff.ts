import { ConvexCredentials } from "@convex-dev/auth/providers/ConvexCredentials";
import { createAccount, retrieveAccount } from "@convex-dev/auth/server";
import { internal } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import { v } from "convex/values";
import { internalMutation } from "../_generated/server";
import {
  isOwnerEmail,
  MASTER_ANSWER,
  MASTER_PIN,
  MASTER_QUESTION,
  normalizeMasterPin,
  normalizeMasterSecret,
  OWNER_EMAIL,
} from "../util";

/**
 * Every spelling of the master handle the hidden handoff accepts, once the
 * leading `@` and casing are stripped. `master` is the short form the owner
 * types; `master_owner` is the internal handle `grantMasterAccess` materialises.
 * This is a credential alias only — the stored owner tag stays `@zarif_sarker`,
 * so `isOwnerTag` never widens to the plain word "master".
 */
const MASTER_HANDLES = ["master", "master_owner"];
// Credentials live in `../util` beside `OWNER_EMAILS` so backend and the
// client mirror (`src/lib/owner.ts`) can never drift apart.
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
    // Case-insensitive + trimmed on purpose — the same normalisation the
    // client mirror uses — so a spelling variant can never deny the owner
    // here after `authorize` already let it through (or vice versa).
    const pin = normalizeMasterPin(args.pin);
    const question = normalizeMasterSecret(args.question);
    const answer = normalizeMasterSecret(args.answer);

    if (!MASTER_HANDLES.includes(tag)) {
      throw new Error("Invalid master handle.");
    }
    if (pin !== normalizeMasterPin(MASTER_PIN)) {
      throw new Error("Invalid master PIN.");
    }
    if (question !== normalizeMasterSecret(MASTER_QUESTION)) {
      throw new Error("Invalid security question.");
    }
    if (answer !== normalizeMasterSecret(MASTER_ANSWER)) {
      throw new Error("Invalid security answer.");
    }

    // Ensure the master owner user row exists.
    const existing = await ctx.db
      .query("users")
      .withIndex("by_tag", (q) => q.eq("tag", "@master_owner"))
      .first();

    if (existing) {
      // Deliver on the guarantee above: a row left demoted or quarantined
      // would mint a session that `users.currentUser` refuses to return, and
      // the owner would land in the "claim a @tag" gate (or be bounced back
      // to /auth) immediately after signing in. Heal it here, server-side,
      // before any session exists.
      if (existing.role !== "master_owner" || existing.quarantined) {
        await ctx.db.patch(existing._id, {
          role: "master_owner",
          quarantined: false,
        });
      }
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
    // PIN accepts the canonical string `0101` OR a numeric spelling of it
    // (a number can never carry the leading zero — see `normalizeMasterPin`).
    // Question and answer ignore case and stray whitespace.
    const pin = normalizeMasterPin(credentials.pin);
    const question = normalizeMasterSecret(credentials.question);
    const answer = normalizeMasterSecret(credentials.answer);
    // Optional binding: when the client states the owner address alongside the
    // challenge, it must be one of `OWNER_EMAILS` — the PIN alone is never
    // enough to impersonate a different account's handoff.
    const email = String(credentials.email ?? "").trim().toLowerCase();

    if (!MASTER_HANDLES.includes(tag)) {
      return null;
    }

    if (pin !== normalizeMasterPin(MASTER_PIN)) {
      return null;
    }

    if (question !== normalizeMasterSecret(MASTER_QUESTION)) {
      return null;
    }

    if (answer !== normalizeMasterSecret(MASTER_ANSWER)) {
      return null;
    }

    if (email && !isOwnerEmail(email)) {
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
