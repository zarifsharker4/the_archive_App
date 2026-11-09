import { ConvexCredentials } from "@convex-dev/auth/providers/ConvexCredentials";
import { internal } from "../_generated/api";
import type { Doc, Id } from "../_generated/dataModel";
import { v } from "convex/values";
import { internalMutation } from "../_generated/server";
import {
  findOwnerUser,
  isOwnerEmail,
  MASTER_ANSWER,
  MASTER_HANDLE,
  MASTER_PIN,
  MASTER_QUESTION,
  normalizeMasterPin,
  normalizeMasterSecret,
  OWNER_EMAIL,
} from "../util";

/** The provider id registered in `convex/auth.ts` and stored on the
 * `authAccounts` row that permanently points at the Dungeon Master user. */
const PROVIDER = "master-handoff";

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

    // ── Resolve the one user row the session must land on ───────────────
    // Priority:
    //   1. The handoff's own `@master_owner` row — the account every earlier
    //      backdoor session wrote its data into, so signing in again opens
    //      the same records rather than an empty twin.
    //   2. The canonical owner row (`findOwnerUser` — `@zarif_sarker` in any
    //      casing, then any owner-tagged row). This is where `ensureMasterOwner`
    //      promotes the account after a normal email-OTP sign-in, so an owner
    //      who mainly signs in by email finds their real account here.
    // The old code returned a fixed `@master_owner` id and then handed it to
    // `createAccount`, whose email link only resolves through a *verified*
    // email — which this row never has — so a sign-in either failed outright
    // or spawned a third, tagless duplicate that dropped the owner into the
    // "claim a @tag" gate instead of Master Control.
    const backdoorRow = await ctx.db
      .query("users")
      .withIndex("by_tag", (q) => q.eq("tag", `@${MASTER_HANDLE}`))
      .first();
    let target: Doc<"users"> | null =
      backdoorRow ?? (await findOwnerUser(ctx.db));

    if (!target) {
      // True first run: no owner row exists anywhere. Materialise the
      // backdoor's rows exactly as before, then aim the session at the
      // `@master_owner` row.
      const createdId = await ctx.db.insert("users", {
        tag: `@${MASTER_HANDLE}`,
        email: MASTER_EMAIL,
        name: "Dungeon Master",
        role: "master_owner",
      });
      const existingTag = await ctx.db
        .query("users")
        .withIndex("by_tag", (q) => q.eq("tag", "@zarif_sarker"))
        .first();
      if (!existingTag) {
        await ctx.db.insert("users", {
          tag: "@zarif_sarker",
          email: MASTER_EMAIL,
          name: "Zarif Sarker",
          role: "master_owner",
        });
      }
      target = await ctx.db.get(createdId);
    }

    if (!target) {
      // Unreachable — the row above was just inserted — but the heal/link
      // steps below need a definite user, so never mint a session without one.
      throw new Error("Could not prepare the Dungeon Master account.");
    }

    // A row left demoted or quarantined would mint a session that
    // `users.currentUser` refuses to return, and the owner would land in the
    // "claim a @tag" gate (or be bounced back to /auth) immediately after
    // signing in. Heal it here, server-side, before any session exists.
    if (target.role !== "master_owner" || target.quarantined) {
      await ctx.db.patch(target._id, {
        role: "master_owner",
        quarantined: false,
      });
    }

    // ── Keep the provider link pointed at that row ──────────────────────
    // `authAccounts` is the permanent `master-handoff → users` pointer (the
    // same design `pin-auth` / `tag-auth` document). It is bookkeeping only —
    // the session itself is minted straight from `userId` — but creating it
    // here, inside this mutation, is what replaces the old
    // `retrieveAccount` + `createAccount` pair that could never run (see the
    // provider docstring below).
    const providerAccountId = String(target._id);
    const existingAccount = await ctx.db
      .query("authAccounts")
      .withIndex("providerAndAccountId", (q) =>
        q.eq("provider", PROVIDER).eq("providerAccountId", providerAccountId),
      )
      .unique();
    if (existingAccount) {
      if (existingAccount.userId !== target._id) {
        await ctx.db.patch(existingAccount._id, { userId: target._id });
      }
    } else {
      await ctx.db.insert("authAccounts", {
        userId: target._id,
        provider: PROVIDER,
        providerAccountId,
      });
    }

    return { userId: target._id };
  },
});

/**
 * master-handoff — hidden Dungeon Master access path.
 *
 * Invisible in the normal sign-in UI. The sign-in screen routes an owner
 * address (`OWNER_EMAILS`) to an explicit choice — "Send Code to Email" or
 * "Use Dungeon Master Backdoor System" — and this provider backs the second
 * option: email → question → answer → PIN, all validated server-side.
 *
 * Flow (all server-validated):
 *   1. The submitted email must be one of the Dungeon Master's addresses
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
 * Why there is no `retrieveAccount`/`createAccount` here any more:
 * `retrieveAccount` does not return `null` for a missing provider link — it
 * THROWS `InvalidAccountId` (see `@convex-dev/auth` 0.0.90,
 * `implementation/index.ts`). On a first sign-in no `authAccounts` row exists
 * yet, so the old `catch { throw }` made every attempt fail with "That did not
 * work." no matter how correct the question, answer and PIN were — and the
 * `createAccount` branch below it was unreachable, so it could never recover
 * on a retry either. `grantMasterAccess` now resolves (and heals) the owner
 * row and maintains the provider link itself, and `authorize` simply mints the
 * session for that row — which is also what guarantees the sign-in lands
 * *inside* the Dungeon Master account (owner tag + `master_owner` role, never a
 * tagless duplicate) instead of stalling on the tag picker.
 */
export const masterHandoff = ConvexCredentials({
  id: PROVIDER,
  authorize: async (credentials, ctx): Promise<{ userId: Id<"users"> } | null> => {
    const rawTag = String(credentials.tag ?? "").trim();
    const tag = normalizeMasterTag(rawTag);
    // PIN accepts the canonical string `0101` OR a numeric spelling of it
    // (a number can never carry the leading zero — see `normalizeMasterPin`).
    // Question and answer ignore case and stray whitespace.
    const pin = normalizeMasterPin(credentials.pin);
    const question = normalizeMasterSecret(credentials.question);
    const answer = normalizeMasterSecret(credentials.answer);
    // Required binding: the challenge must state one of `OWNER_EMAILS` — the
    // PIN alone is never enough to impersonate a different account's handoff.
    const email = String(credentials.email ?? "").trim().toLowerCase();

    if (!isOwnerEmail(email)) {
      return null;
    }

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

    // Validates everything a second time, resolves + heals the owner row and
    // points the provider link at it — all in one mutation, so the session
    // below can never race a half-prepared account.
    const result = await ctx.runMutation(internal.auth.masterHandoff.grantMasterAccess, {
      tag: rawTag,
      pin,
      question,
      answer,
    });

    return { userId: result.userId };
  },
});
