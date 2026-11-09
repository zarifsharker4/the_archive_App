import { v } from "convex/values";
import type { Doc, Id } from "./_generated/dataModel";
import {
  internalMutation,
  mutation,
  query,
  type MutationCtx,
} from "./_generated/server";
import { randomToken } from "./referrals";
import {
  findOwnerUser,
  isOwnerEmail,
  isOwnerTag,
  makePinHash,
  MASTER_PIN,
  OWNER_EMAIL,
  OWNER_EMAILS,
  OWNER_TAG,
  pinLookup,
} from "./util";

/**
 * Automated Dungeon Master account check + provisioning.
 *
 * The Dungeon Master backdoor (`auth/masterHandoff.ts`) already materialises
 * the owner rows on a true first run — but only at the moment the owner actually
 * walks the question → answer → PIN challenge. This mutation closes the same
 * gap BEFORE any of that: whenever the sign-in screen (or the CLI) runs it, it
 * guarantees the canonical account exists, is healed, and is reachable — so
 * either authorized address can access Master Control from anywhere without a
 * bootstrap problem.
 *
 * Everything is derived from the backend's own constants in `util.ts`; the
 * caller passes nothing, so a request can never provision an attacker-chosen
 * account. It is fully idempotent:
 *
 *   1. CHECK  — find the owner row (owner-tag spellings first, then the hidden
 *               `@master_owner` handle, then any row bound to an owner email).
 *   2. CREATE — when nothing exists, insert the canonical row:
 *               `@Zarif_Sarker` · `zarifsharker3@gmail.com` ·
 *               `role: "master_owner"`.
 *   3. HEAL   — a found row that was demoted/quarantined or lost its owner
 *               tag/email is repaired in place (never re-created), so no
 *               second owner account can ever diverge from the first.
 *   4. BIND   — wire the `email-otp` credential for **both** authorized
 *               addresses (`OWNER_EMAILS`) onto the row, so a normal OTP
 *               sign-in with either inbox lands INSIDE the master account
 *               instead of a fresh tagless twin that `ensureMasterOwner` then
 *               has to sweep/merge.
 *   5. PIN    — when the account has no 4-digit login PIN yet, provision the
 *               `0101` Dungeon Master PIN (salted hash + indexed lookup,
 *               exactly as `restoreSoleMasterOwner` does). An existing PIN is
 *               never overwritten.
 */

type OwnerRow = {
  user: Doc<"users">;
  created: boolean;
  healed: boolean;
};

/** Find, create or heal the single canonical Dungeon Master row. */
async function ensureOwnerRow(ctx: MutationCtx): Promise<OwnerRow> {
  let target: Doc<"users"> | null = await findOwnerUser(ctx.db);

  // The account may already exist but under no owner-facing spelling:
  // someone verified OTP for an owner address and got a plain row. Hit the
  // email index first so a large users table cannot hide that row behind a
  // bounded scan and make provisioning create a second, data-less account.
  if (!target) {
    for (const address of OWNER_EMAILS) {
      const hit = await ctx.db
        .query("users")
        .withIndex("email", (q) => q.eq("email", address))
        .first();
      if (hit) {
        target = hit;
        break;
      }
    }
  }
  if (!target) {
    const rows = await ctx.db.query("users").take(1000);
    target = rows.find((user) => isOwnerEmail(user.email)) ?? null;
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
    // Unreachable (the insert above just happened), but the steps below need a
    // definite row.
    throw new Error("Could not provision the Dungeon Master account.");
  }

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

  const fresh = await ctx.db.get(target._id);
  return {
    user: fresh ?? target,
    created,
    healed: needsRole || needsEmail || needsTag,
  };
}

/**
 * Point an `email-otp` credential at the owner row.
 *
 * `email-otp` account ids are the lower-cased address (see
 * `auth/DevEmailOTP.ts`), so upserting the provider link is enough for the next
 * OTP verification of that inbox to resolve the Dungeon Master account. The
 * address is only the account *name*: the verification code still goes to that
 * inbox, so this bind never hands the account to anyone who cannot read it.
 */
async function bindEmailAccount(
  ctx: MutationCtx,
  userId: Id<"users">,
  email: string,
): Promise<boolean> {
  const address = email.trim().toLowerCase();
  const link = await ctx.db
    .query("authAccounts")
    .withIndex("providerAndAccountId", (q) =>
      q.eq("provider", "email-otp").eq("providerAccountId", address),
    )
    .unique();
  if (!link) {
    await ctx.db.insert("authAccounts", {
      userId,
      provider: "email-otp",
      providerAccountId: address,
    });
    return true;
  }
  if (link.userId !== userId) {
    await ctx.db.patch(link._id, { userId });
    return true;
  }
  return false;
}

export const provisionMasterOwner = mutation({
  args: {},
  handler: async (ctx) => {
    const { user, created, healed } = await ensureOwnerRow(ctx);

    let emailBound = false;
    for (const address of OWNER_EMAILS) {
      if (await bindEmailAccount(ctx, user._id, address)) emailBound = true;
    }

    // Dungeon Master login PIN `0101` — created only when the row has none, so
    // a PIN the owner rotated later is never clobbered by a re-run.
    let pinProvisioned = false;
    if (!user.loginPinHash) {
      const salt = randomToken().slice(0, 8);
      await ctx.db.patch(user._id, {
        loginPinHash: makePinHash(salt, MASTER_PIN),
        loginPinSetAt: Date.now(),
        loginPinLookup: pinLookup(MASTER_PIN),
      });
      pinProvisioned = true;
    }

    return {
      created,
      userId: user._id,
      tag: user.tag ?? OWNER_TAG,
      email: OWNER_EMAIL,
      healed,
      emailBound,
      emailBoundAddresses: [...OWNER_EMAILS],
      pinProvisioned,
    };
  },
});

/**
 * Bind one authorized Dungeon Master inbox to the canonical owner row.
 *
 * Called by `auth/DevEmailOTP.ts` after the OTP for that inbox is verified and
 * before the provider looks up / creates its account, so both authorized
 * addresses open the same owner account instead of fighting over the @tag.
 * Refuses any address outside `OWNER_EMAILS`, so it cannot be used to hand the
 * account to someone else.
 */
export const bindOwnerEmail = internalMutation({
  args: { email: v.string() },
  handler: async (ctx, { email }) => {
    const address = email.trim().toLowerCase();
    if (!isOwnerEmail(address)) {
      throw new Error("That address is not an authorized Dungeon Master address.");
    }
    const { user } = await ensureOwnerRow(ctx);
    const bound = await bindEmailAccount(ctx, user._id, address);
    return { userId: user._id, bound };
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
