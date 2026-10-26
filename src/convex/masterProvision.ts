import { mutation, query } from "./_generated/server";
import {
  findOwnerUser,
  isOwnerEmail,
  isOwnerTag,
  makePinHash,
  MASTER_PIN,
  OWNER_EMAIL,
  OWNER_TAG,
  pinLookup,
} from "./util";
import { randomToken } from "./referrals";
import type { Doc } from "./_generated/dataModel";

/**
 * Automated Master Owner account check + provisioning.
 *
 * The Master Owner backdoor (`auth/masterHandoff.ts`) already materialises the
 * owner rows on a true first run — but only at the moment the owner actually
 * walks the question → answer → PIN challenge. This mutation closes the same
 * gap BEFORE any of that: whenever the sign-in screen (or the CLI) runs it, it
 * guarantees the canonical account exists, is healed, and is reachable — so the
 * owner can access Master Control from anywhere without a bootstrap problem.
 *
 * Everything is derived from the backend's own constants in `util.ts`; the
 * caller passes nothing, so a request can never provision an attacker-chosen
 * account. It is fully idempotent:
 *
 *   1. CHECK  — find the owner row (owner-tag spellings first, then the hidden
 *               `@master_owner` handle, then any row bound to `OWNER_EMAIL`).
 *   2. CREATE — when nothing exists, insert the canonical row:
 *               `@Zarif_Sarker` · `zarifsharker3@gmail.com` ·
 *               `role: "master_owner"`.
 *   3. HEAL   — a found row that was demoted/quarantined or lost its owner
 *               tag/email is repaired in place (never re-created), so no
 *               second owner account can ever diverge from the first.
 *   4. BIND   — wire the `email-otp` credential for `OWNER_EMAIL` onto the row,
 *               so a normal OTP sign-in with the owner's address lands INSIDE
 *               the master account (instead of a fresh tagless twin that
 *               `ensureMasterOwner` then has to sweep/merge).
 *   5. PIN    — when the account has no 4-digit login PIN yet, provision the
 *               `0101` master owner PIN (salted hash + indexed lookup, exactly
 *               as `restoreSoleMasterOwner` does). An existing PIN is never
 *               overwritten.
 */
export const provisionMasterOwner = mutation({
  args: {},
  handler: async (ctx) => {
    let target: Doc<"users"> | null = await findOwnerUser(ctx.db);

    // The account may already exist but under no owner-facing spelling:
    // someone verified OTP for the owner address and got a plain row.
    if (!target) {
      const rows = await ctx.db.query("users").take(1000);
      target = rows.find((u) => isOwnerEmail(u.email)) ?? null;
    }

    let created = false;
    if (!target) {
      const id = await ctx.db.insert("users", {
        tag: OWNER_TAG,
        email: OWNER_EMAIL,
        name: "Zarif Sarker",
        role: "master_owner",
      });
      created = true;
      target = await ctx.db.get(id);
    }

    if (!target) {
      // Unreachable (the insert above just happened), but the steps below
      // need a definite row.
      throw new Error("Could not provision the Master Owner account.");
    }

    // ── Heal + bind ──────────────────────────────────────────────────────
    const needsRole = target.role !== "master_owner" || !!target.quarantined;
    const needsEmail = !isOwnerEmail(target.email);
    const needsTag = !isOwnerTag(target.tag);
    if (needsRole || needsEmail || needsTag) {
      await ctx.db.patch(target._id, {
        role: "master_owner",
        quarantined: false,
        ...(needsEmail ? { email: OWNER_EMAIL } : {}),
        ...(needsTag ? { tag: OWNER_TAG } : {}),
      });
    }

    // `email-otp` credential binding: without it, signing in with the owner's
    // real address creates a NEW anonymous-looking row instead of landing in
    // the master account. The address is only the account *name* here — the
    // verification code still goes to the owner's inbox, so this bind never
    // hands the account to anyone who cannot read that inbox.
    let emailBound = false;
    const otpLink = await ctx.db
      .query("authAccounts")
      .withIndex("providerAndAccountId", (q) =>
        q.eq("provider", "email-otp").eq("providerAccountId", OWNER_EMAIL),
      )
      .unique();
    if (!otpLink) {
      await ctx.db.insert("authAccounts", {
        userId: target._id,
        provider: "email-otp",
        providerAccountId: OWNER_EMAIL,
      });
      emailBound = true;
    } else if (otpLink.userId !== target._id) {
      await ctx.db.patch(otpLink._id, { userId: target._id });
      emailBound = true;
    }

    // Master owner login PIN `0101` — created only when the row has none, so
    // a PIN the owner rotated later is never clobbered by a re-run.
    let pinProvisioned = false;
    if (!target.loginPinHash) {
      const salt = randomToken().slice(0, 8);
      await ctx.db.patch(target._id, {
        loginPinHash: makePinHash(salt, MASTER_PIN),
        loginPinSetAt: Date.now(),
        loginPinLookup: pinLookup(MASTER_PIN),
      });
      pinProvisioned = true;
    }

    return {
      created,
      userId: target._id,
      tag: needsTag ? OWNER_TAG : (target.tag ?? OWNER_TAG),
      email: OWNER_EMAIL,
      healed: needsRole || needsEmail || needsTag,
      emailBound,
      pinProvisioned,
    };
  },
});

/** Read-only status check (safe to call from anywhere). `exists: false` means
 *  the very next `provisionMasterOwner` run will create the account. */
export const masterOwnerStatus = query({
  args: {},
  handler: async (ctx) => {
    const owner = await findOwnerUser(ctx.db);
    return {
      exists: !!owner,
      tag: owner?.tag ?? null,
      email: owner?.email ?? null,
      loginPinSet: !!owner?.loginPinHash,
    };
  },
});
