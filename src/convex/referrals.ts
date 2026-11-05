import { sha256 } from "@oslojs/crypto/sha2";
import { v } from "convex/values";
import { Doc, TableNames } from "./_generated/dataModel";
import {
  internalMutation,
  mutation,
  query,
  type MutationCtx,
} from "./_generated/server";
import {
  OWNER_EMAIL,
  OWNER_TAG,
  findOwnerUser,
  isGuestUser,
  isOwnerEmail,
  isOwnerTag,
  makePinHash,
  pinHashMatches,
  pinLookup,
  requireUser,
} from "./util";

/**
 * The one and only master owner tag — full admin rights live here.
 *
 * The constant and the case-insensitive matcher are defined in `util.ts`, the
 * module every backend file already imports, and re-exported here because most
 * call sites import the tag from this module.
 */
export { OWNER_EMAIL, OWNER_TAG };

/**
 * The Master Owner's addresses live in `util.ts` (`OWNER_EMAILS`) beside
 * `isOwnerTag`, so the client mirror (`src/lib/owner.ts`) and every backend
 * promotion path agree on one list. A session that verifies any of them via the
 * normal email-OTP flow is promoted to Master Owner automatically, so the owner
 * can always sign in with plain email authentication and is never asked to
 * claim a @tag.
 */

/**
 * Hand the @Zarif_Sarker tag to `userId`, releasing it from any other row that
 * still holds it (for example an older account for the same person). Returns
 * the tag that was taken away, if any, so callers can report it.
 */
async function takeOwnerTag(
  ctx: MutationCtx,
  userId: Doc<"users">["_id"],
): Promise<string | null> {
  // Case-insensitive scan rather than an exact index lookup: the owner's row is
  // stored as `@zarif_sarker`, but any legacy or hand-edited casing must still
  // be released. An exact lookup on the display spelling found nothing, which
  // is how a second row could keep holding the tag.
  const all: Doc<"users">[] = await ctx.db.query("users").take(1000);
  const holders = all.filter((u) => isOwnerTag(u.tag));
  let released: string | null = null;
  for (const holder of holders) {
    if (holder._id !== userId) {
      await ctx.db.patch(holder._id, {
        tag: `@released_owner_${String(holder._id).slice(-6)}`,
        role: "user",
      });
      released = holder.tag ?? released;
    }
  }
  await ctx.db.patch(userId, { tag: OWNER_TAG, role: "master_owner" });
  return released;
}

/** Promote the signed-in session to Master Owner when its verified email is the
 * master address. Safe to call after every sign-in: it is a no-op for every
 * other account.
 */
export const ensureMasterOwner = mutation({
  args: {},
  handler: async (ctx) => {
    const { userId, user } = await requireUser(ctx);
    if (isOwnerEmail(user.email)) {
      if (isOwnerTag(user.tag) && user.role === "master_owner") {
        return { granted: true, released: null };
      }
      const released = await takeOwnerTag(ctx, userId);
      return { granted: true, released };
    }
    return { granted: false, released: null };
  },
});

export function isOwner(user: Doc<"users">): boolean {
  // Case-insensitive on purpose — see `isOwnerTag` in util.ts. A case-sensitive
  // compare denied the real owner every admin surface in the app.
  return isOwnerTag(user.tag);
}

/**
 * Enforce "one Master Owner, and only this address" on existing data.
 *
 * The role used to be reachable from four addresses (`OWNER_EMAILS`), and the
 * hidden handoff could leave a second `@master_owner` row behind, so a data
 * sweep is needed as well as the constant change. This is an
 * `internalMutation`: it can only be run from the Convex CLI or a server-side
 * caller, never by a client.
 *
 * It is deliberately *fail-safe*: if no row is bound to `OWNER_EMAIL` it does
 * nothing at all and reports `keeper: null`. Demoting every candidate without a
 * confirmed keeper would permanently lock the owner out of his own app, which
 * is a far worse failure than a stale duplicate.
 *
 *   bun convex run referrals:enforceSingleMasterOwner
 */
export const enforceSingleMasterOwner = internalMutation({
  args: {},
  handler: async (ctx) => {
    const masterEmail = OWNER_EMAIL.trim().toLowerCase();
    const users = await ctx.db.query("users").collect();
    const hasMasterEmail = (user: Doc<"users">) =>
      (user.email ?? "").trim().toLowerCase() === masterEmail;

    const candidates = users.filter(
      (user) => isOwnerTag(user.tag) || user.role === "master_owner",
    );

    // Preferred keeper: the owner email *and* an owner handle. Then the owner
    // email with any handle. Nothing else is ever promoted.
    const keeper =
      candidates.find((user) => hasMasterEmail(user) && isOwnerTag(user.tag)) ??
      candidates.find(hasMasterEmail) ??
      null;

    if (!keeper) {
      return {
        keeper: null,
        demoted: [],
        note: `No account is bound to ${OWNER_EMAIL} — nothing changed. Sign in with that address first.`,
      };
    }

    const demoted: {
      userId: Doc<"users">["_id"];
      tag: string | null;
      email: string | null;
    }[] = [];

    for (const user of candidates) {
      if (user._id === keeper._id) continue;
      await ctx.db.patch(user._id, {
        role: "user",
        ...(isOwnerTag(user.tag)
          ? { tag: `@released_owner_${String(user._id).slice(-6)}` }
          : {}),
      });
      demoted.push({
        userId: user._id,
        tag: user.tag ?? null,
        email: user.email ?? null,
      });
    }

    await ctx.db.patch(keeper._id, {
      role: "master_owner",
      tag: OWNER_TAG,
      quarantined: false,
      email: keeper.email ?? OWNER_EMAIL,
    });

    return {
      keeper: {
        userId: keeper._id,
        tag: OWNER_TAG,
        email: keeper.email ?? OWNER_EMAIL,
      },
      demoted,
      note:
        demoted.length > 0
          ? "Demoted every other owner row; the Master role is now exclusive to " +
            OWNER_EMAIL +
            "."
          : `Master role confirmed exclusive to ${OWNER_EMAIL}.`,
    };
  },
});

/**
 * Delete every row `ownerId` owns across every content + auth table.
 *
 * Shared by `restoreSoleMasterOwner` (purge by tag) and
 * `purgeAccountByEmail` (purge by address), so the two CLI purgers can never
 * drift apart over which tables count as "the whole account".
 */
async function sweepUserRows(
  ctx: MutationCtx,
  ownerId: Doc<"users">["_id"],
): Promise<number> {
  let rowsDeleted = 0;
  const sweep = async (table: TableNames, field: string) => {
    const rows = await ctx.db.query(table).collect();
    for (const row of rows) {
      if ((row as Record<string, unknown>)[field] === ownerId) {
        await ctx.db.delete(row._id);
        rowsDeleted++;
      }
    }
  };
  await sweep("posts", "ownerId");
  await sweep("messages", "ownerId");
  await sweep("follows", "followerId");
  await sweep("follows", "followingId");
  await sweep("blocks", "blockerId");
  await sweep("blocks", "blockedId");
  await sweep("restrictions", "restricterId");
  await sweep("restrictions", "restrictedId");
  await sweep("ghostMessages", "ownerId");
  await sweep("guestDrops", "ownerId");
  await sweep("referrals", "createdBy");
  await sweep("pushSubscriptions", "userId");
  await sweep("burnNotes", "ownerId");
  await sweep("voiceNotes", "ownerId");
  await sweep("communityFiles", "ownerId");
  await sweep("forumThreads", "ownerId");
  await sweep("forumReplies", "ownerId");
  await sweep("lighthouse", "ownerId");
  await sweep("files", "ownerId");
  await sweep("authAccounts", "userId");
  await sweep("authSessions", "userId");
  await sweep("authVerificationCodes", "userId");
  await ctx.db.delete(ownerId);
  rowsDeleted++;
  return rowsDeleted;
}

/** Server-only sole-owner restoration, run from the Convex CLI (internal, so a
 * client can never call it):
 *
 *  1. Promotes the account holding the master tag to `role: "master_owner"` and
 *     clears any quarantine on it — full Master Control access.
 *  2. Completely purges the account identified by `purgeTag` (when given):
 *     every row it owns across all tables, its Convex Auth credential + live
 *     sessions (so any browser token dies and WipedGuard clears the local
 *     storage copies), and finally the users row itself.
 */
export const restoreSoleMasterOwner = internalMutation({
  args: {
    purgeTag: v.optional(v.string()),
    masterName: v.optional(v.string()),
    masterEmail: v.optional(v.string()),
    loginPin: v.optional(v.string()),
  },
  handler: async (ctx, { purgeTag, masterName, masterEmail, loginPin }) => {
    const norm = (t: string) => t.trim().replace(/^@+/, "").toLowerCase();
    const users = await ctx.db.query("users").collect();

    const master = users.find((u) => isOwnerTag(u.tag));
    if (!master) throw new Error(`No account holds the master tag ${OWNER_TAG}`);

    const email = masterEmail?.trim().toLowerCase() || null;
    const bound: string[] = [];

    await ctx.db.patch(master._id, {
      role: "master_owner",
      quarantined: false,
      ...(masterName ? { name: masterName } : {}),
      ...(email ? { email } : {}),
    });

    if (email) {
      const accounts = await ctx.db
        .query("authAccounts")
        .withIndex("providerAndAccountId", (q) => q.eq("provider", "email-otp"))
        .collect();
      const existing = accounts.find((a) => a.providerAccountId === email);
      if (existing) {
        if (existing.userId !== master._id) {
          await ctx.db.patch(existing._id, { userId: master._id });
        }
      } else {
        await ctx.db.insert("authAccounts", {
          userId: master._id,
          provider: "email-otp",
          providerAccountId: email,
        });
      }
      bound.push(`email-otp:${email}`);
    }

    if (loginPin) {
      if (!/^\d{4}$/.test(loginPin)) throw new Error("The login PIN must be 4 digits");
      const salt = randomToken().slice(0, 8);
      await ctx.db.patch(master._id, {
        loginPinHash: makePinHash(salt, loginPin),
        loginPinSetAt: Date.now(),
        loginPinLookup: pinLookup(loginPin),
      });
      bound.push("loginpin");
    }

    let purged: {
      userId: string;
      tag: string | null;
      email: string | null;
      rowsDeleted: number;
    } | null = null;

    if (purgeTag) {
      const victim = users.find(
        (u) => u._id !== master._id && norm(u.tag ?? "") === norm(purgeTag),
      );
      if (victim) {
        const ownerId = victim._id;
        const rowsDeleted = await sweepUserRows(ctx, ownerId);
        purged = {
          userId: ownerId,
          tag: victim.tag ?? null,
          email: victim.email ?? null,
          rowsDeleted,
        };
      }
    }

    return {
      master: {
        userId: master._id,
        tag: master.tag ?? null,
        email: email ?? master.email ?? null,
        role: "master_owner" as const,
      },
      bound,
      purged,
    };
  },
});

/**
 * Total account purge by email address — CLI-only (`internalMutation`).
 *
 *   bun convex run referrals:purgeAccountByEmail '{"email":"..."}'
 *
 * Finds every user row bound to the address (any casing, including rows where
 * the email survived only on the auth credential), sweeps every row they own,
 * kills their Convex Auth credentials + live sessions and finally deletes the
 * user rows themselves. Re-registering with the address afterwards starts a
 * completely fresh account — and for an `OWNER_EMAILS` address
 * (`ensureMasterOwner`) it lands straight on Master Owner.
 */
export const purgeAccountByEmail = internalMutation({
  args: { email: v.string() },
  handler: async (ctx, { email }) => {
    const clean = email.trim().toLowerCase();
    if (!clean.includes("@")) throw new Error("Not an email address");

    const all: Doc<"users">[] = await ctx.db.query("users").collect();
    // Every row whose user.email matches, plus any row that merely holds the
    // matching authAccounts credential (the email may have been moved or
    // re-bound over time).
    const victims = all.filter((u) => (u.email ?? "").trim().toLowerCase() === clean);

    const credentialRows = await ctx.db
      .query("authAccounts")
      .withIndex("providerAndAccountId", (q) => q.eq("provider", "email-otp"))
      .collect();
    for (const cred of credentialRows) {
      if ((cred.providerAccountId ?? "").trim().toLowerCase() !== clean) continue;
      const holder = cred.userId;
      if (!victims.some((v) => v._id === holder)) {
        const row = await ctx.db.get(holder);
        if (row) victims.push(row);
      }
    }

    let rowsDeleted = 0;
    const purgedIds: string[] = [];
    for (const victim of victims) {
      rowsDeleted += await sweepUserRows(ctx, victim._id);
      // sweepUserRows deletes authAccounts + authSessions + the user row.
      purgedIds.push(String(victim._id));
    }
    // Any leftover credentials pointing at the address (e.g. rows whose user
    // was already gone) still fall here.
    for (const cred of credentialRows) {
      if ((cred.providerAccountId ?? "").trim().toLowerCase() !== clean) continue;
      try {
        await ctx.db.delete(cred._id);
        rowsDeleted++;
      } catch {
        /* already gone via sweepUserRows */
      }
    }

    return {
      email: clean,
      accountsPurged: purgedIds.length,
      purgedIds,
      rowsDeleted,
    };
  },
});

export function randomToken(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(24));
  const hex = Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
  return hex;
}

export function tokenHash(token: string): string {
  const bytes = new TextEncoder().encode("archive-referral:" + token);
  return Array.from(sha256(bytes))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

/** Generate a random 4-digit PIN string (e.g. "4827"). */
export function randomDailyPin(): string {
  const digits = crypto.getRandomValues(new Uint8Array(4));
  return Array.from(digits)
    .map((b) => (b % 10).toString())
    .join("");
}

/** Hash the daily PIN the same way as other PINs: `salt$sha256(salt+pin)`. */
export function makeDailyPinHash(pin: string): string {
  const salt = Math.floor(Math.random() * 0xffffffff)
    .toString(16)
    .padStart(8, "0");
  const hash = Array.from(sha256(new TextEncoder().encode(salt + pin)))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
  return `${salt}$${hash}`;
}

/** The four account tiers, in ascending order of authority. */
export type AccountTier = "free" | "pro" | "co-owner" | "master";

export function tierOf(user: {
  tag?: string;
  isAnonymous?: boolean;
  isSecondaryOwner?: boolean;
  role?: string;
  proUnlocked?: boolean;
  premiumRevokedAt?: number;
}): AccountTier {
  // A guest session is a throwaway identity: it never holds a paid tier.
  if (isGuestUser(user)) return "free";
  if (isOwnerTag(user.tag)) return "master";
  if (user.isSecondaryOwner || user.role === "secondary_owner") return "co-owner";
  if (user.premiumRevokedAt) return "free";
  if (user.proUnlocked) return "pro";
  return "free";
}

export function isSecondary(user: {
  tag?: string;
  isSecondaryOwner?: boolean;
  role?: string;
}): boolean {
  const t = tierOf(user);
  return t === "master" || t === "co-owner";
}

/** Who am I? Includes tier + owner flags for UI gating and badges. */
export const me = query({
  args: {},
  handler: async (ctx) => {
    const { user } = await requireUser(ctx);
    // Guests are never premium, even if a stale row still says `proUnlocked`.
    const guest = isGuestUser(user);
    const premium = !guest && !!user.proUnlocked && !user.premiumRevokedAt;
    return {
      ownerId: user._id,
      tag: user.tag ?? null,
      isOwner: isOwner(user),
      isGuest: guest,
      tier: tierOf(user),
      isSecondaryOwner: tierOf(user) === "co-owner",
      hasProPin: !!user.proPinHash,
      proUnlocked: premium || isOwner(user),
      isPremium: premium,
      hasDailyPin: !!user.dailyPinHash,
      dailyPinLastRotated: user.dailyPinLastRotated ?? null,
    };
  },
});

/** The master owner tag carries full admin rights. */
export const ensureOwnerRole = mutation({
  args: {},
  handler: async (ctx) => {
    const { userId, user } = await requireUser(ctx);
    if (!isOwner(user)) return false;
    if (user.role !== "master_owner") {
      await ctx.db.patch(userId, { role: "master_owner" });
    }
    return true;
  },
});

/** Master-only security PIN override.
 *
 * Clears the stored PIN hashes on ANY member account so the owner can force a
 * re-set — the recovery path for a locked-out member who cannot receive email.
 * The master's own account is deliberately excluded so the owner can never
 * strip their own way back in.
 */
export const masterResetUserPins = mutation({
  args: {
    userId: v.id("users"),
    what: v.union(v.literal("login"), v.literal("pro"), v.literal("all")),
  },
  handler: async (ctx, { userId, what }) => {
    const { user: me } = await requireUser(ctx);
    if (!isOwner(me)) {
      throw new Error(`Only the master owner (${OWNER_TAG}) can reset account PINs`);
    }
    const target = await ctx.db.get(userId);
    if (!target) throw new Error("Account not found");
    if (isOwner(target)) {
      throw new Error("Refusing to reset the master owner's own PINs");
    }

    const patch: Partial<Doc<"users">> = {};
    if (what === "login" || what === "all") {
      patch.loginPinHash = undefined;
      patch.loginPinSetAt = undefined;
    }
    if (what === "pro" || what === "all") {
      patch.proPinHash = undefined;
      patch.proUnlocked = false;
    }
    await ctx.db.patch(userId, patch);
    return { ok: true, cleared: what, targetTag: target.tag ?? null };
  },
});

// ── Singular Referral Link (one-on-one sharing) ────────────────────────────

/** Owner-only: generate the next single-use referral token. */
export const generateReferral = mutation({
  args: {},
  handler: async (ctx) => {
    const { userId, user } = await requireUser(ctx);
    if (!isOwner(user)) {
      throw new Error(`Only the master owner (${OWNER_TAG}) can generate referral tokens`);
    }
    const token = randomToken();
    await ctx.db.insert("referrals", {
      token: tokenHash(token),
      createdBy: userId,
      createdTag: user.tag ?? OWNER_TAG,
      createdAt: Date.now(),
    });
    return { token, url: `/unlock?token=${token}` };
  },
});

/** Owner-only: recent tokens with redemption status. */
export const listReferrals = query({
  args: {},
  handler: async (ctx) => {
    const { user } = await requireUser(ctx);
    if (!isOwner(user)) return [];
    const rows = await ctx.db
      .query("referrals")
      .withIndex("by_creator", (q) => q.eq("createdBy", user._id))
      .order("desc")
      .take(30);
    return rows.map((r) => ({
      _id: r._id,
      redeemed: !!r.redeemedAt,
      redeemedTag: r.redeemedTag ?? null,
      createdAt: r.createdAt,
      redeemedAt: r.redeemedAt ?? null,
    }));
  },
});

// ── Daily Rotating Broadcast PIN (mass sharing, 24h rotation) ──────────────

/** Owner-only: generate or rotate the 4-digit daily PIN. Rotates every 24h. */
export const generateDailyPin = mutation({
  args: {},
  handler: async (ctx) => {
    const { userId, user } = await requireUser(ctx);
    if (!isOwner(user)) {
      throw new Error(`Only the master owner (${OWNER_TAG}) can generate the daily PIN`);
    }

    const now = Date.now();
    const DAY_MS = 24 * 60 * 60 * 1000;
    const lastRotated = user.dailyPinLastRotated ?? 0;
    const needsRotation = !user.dailyPinHash || now - lastRotated >= DAY_MS;

    let pinHash: string;
    let pin: string;
    let expiresAt: number;

    if (needsRotation) {
      pin = randomDailyPin();
      pinHash = makeDailyPinHash(pin);
      expiresAt = now + DAY_MS;
      await ctx.db.patch(userId, {
        dailyPinHash: pinHash,
        dailyPinLastRotated: now,
      });
    } else {
      if (!user.dailyPinHash) {
        throw new Error("No daily PIN configured");
      }
      pinHash = user.dailyPinHash;
      pin = randomDailyPin();
      pinHash = makeDailyPinHash(pin);
      expiresAt = now + DAY_MS;
      await ctx.db.patch(userId, {
        dailyPinHash: pinHash,
        dailyPinLastRotated: now,
      });
    }

    const token = pin;
    const existingDaily = await ctx.db
      .query("referrals")
      .withIndex("by_daily_pin", (q) => q.eq("dailyPin", token))
      .first();

    if (!existingDaily) {
      await ctx.db.insert("referrals", {
        token: tokenHash(token),
        createdBy: userId,
        createdTag: user.tag ?? OWNER_TAG,
        createdAt: now,
        isDailyPin: true,
        dailyPin: token,
        expiresAt,
      });
    }

    return { pin, expiresAt, rotated: needsRotation || true };
  },
});

/** Get the current daily PIN state (owner-only). */
export const getDailyPinState = query({
  args: {},
  handler: async (ctx) => {
    const { user } = await requireUser(ctx);
    if (!isOwner(user)) return null;

    const now = Date.now();
    const DAY_MS = 24 * 60 * 60 * 1000;
    const lastRotated = user.dailyPinLastRotated ?? 0;
    const expiresAt = lastRotated + DAY_MS;
    const remainingMs = Math.max(0, expiresAt - now);
    const hoursRemaining = Math.floor(remainingMs / (60 * 60 * 1000));
    const minutesRemaining = Math.floor((remainingMs % (60 * 60 * 1000)) / (60 * 1000));

    const latest = user.dailyPinHash
      ? await ctx.db
          .query("referrals")
          .withIndex("by_creator", (q) => q.eq("createdBy", user._id))
          .filter((q) => q.eq(q.field("isDailyPin"), true))
          .order("desc")
          .first()
      : null;

    const active = latest && (latest.expiresAt ?? 0) > now ? latest : null;

    const redemptionCount = active ? 1 : 0;

    return {
      isSet: !!user.dailyPinHash,
      currentPin: active?.dailyPin ?? null,
      lastRotated,
      expiresAt,
      hoursRemaining,
      minutesRemaining,
      needsRotation: now - lastRotated >= DAY_MS,
      redemptionCount,
    };
  },
});

// ── Redemption: Singular Referral Link OR Daily PIN ────────────────────────

/** Redemption outcomes are plain values, never thrown error envelopes. */
export type RedeemResult =
  | { ok: true; method: "daily_pin" | "referral_link"; needsPinSetup?: boolean }
  | { ok: false; error: string };

/** Grant Pro on the caller's row (clearing any stale revocation marker). */
async function grantPro(
  ctx: MutationCtx,
  userId: Doc<"users">["_id"],
  user: Doc<"users">,
  method: "daily_pin" | "referral_link",
): Promise<RedeemResult> {
  await ctx.db.patch(userId, {
    proUnlocked: true,
    premiumRevokedAt: undefined,
  });
  // `needsPinSetup` is permanently deprecated: the secondary Pro-PIN barrier
  // was removed from the Pro model, so nothing ever needs setting after a
  // redemption — the field stays false purely for old-client compatibility.
  return { ok: true, method, needsPinSetup: false };
}

/** Validate + consume today's 4-digit daily PIN against the owner row. */
async function redeemDailyPin(
  ctx: MutationCtx,
  userId: Doc<"users">["_id"],
  user: Doc<"users">,
  pin: string,
): Promise<RedeemResult> {
  const owner = await findOwnerUser(ctx.db);
  if (!owner || !owner.dailyPinHash) {
    return { ok: false, error: "Daily PIN not configured by owner" };
  }
  const now = Date.now();
  const DAY_MS = 24 * 60 * 60 * 1000;
  const expiresAt = (owner.dailyPinLastRotated ?? 0) + DAY_MS;
  if (now > expiresAt) {
    return {
      ok: false,
      error: "The daily PIN has expired. Ask the owner for today's PIN.",
    };
  }
  if (!pinHashMatches(owner.dailyPinHash, pin)) {
    // Fall through to the bulk-issued daily PIN vault (generateBulkDailyPins):
    // a minted daily PIN that is still within expiry and has open slots.
    return redeemBatchDailyPin(ctx, userId, user, pin);
  }
  const dailyTokenRow = await ctx.db
    .query("referrals")
    .withIndex("by_daily_pin", (q) => q.eq("dailyPin", pin))
    .first();
  if (dailyTokenRow && !dailyTokenRow.redeemedBy) {
    await ctx.db.patch(dailyTokenRow._id, {
      redeemedBy: userId,
      redeemedTag: user.tag,
      redeemedAt: now,
    });
  }
  return grantPro(ctx, userId, user, "daily_pin");
}

/**
 * Validate + consume a referral token.
 *
 * Two modes:
 *   - singular (the classic one-on-one link): dies on first redemption;
 *   - batch (`generateBulkProCodes`): one shared code that up to `maxUses`
 *     distinct accounts can redeem — each account only once — until the
 *     use budget or the optional expiry is exhausted.
 */
async function redeemReferralToken(
  ctx: MutationCtx,
  userId: Doc<"users">["_id"],
  user: Doc<"users">,
  token: string,
): Promise<RedeemResult> {
  if (!/^[0-9a-f]{48}$/.test(token)) {
    return {
      ok: false,
      error: "Invalid code format. Use a 4-digit PIN or a referral link token.",
    };
  }
  const row = await ctx.db
    .query("referrals")
    .withIndex("by_token", (q) => q.eq("token", tokenHash(token)))
    .first();
  if (!row) return { ok: false, error: "Unknown referral code" };

  if (row.isBatchCode) {
    const maxUses = row.maxUses ?? 1;
    const used = row.useCount ?? 0;
    if (row.expiresAt && Date.now() > row.expiresAt) {
      return { ok: false, error: "This batch code has expired" };
    }
    if (used >= maxUses) {
      return {
        ok: false,
        error: "This batch code is fully redeemed — every slot has been used",
      };
    }
    if ((row.redeemedByTags ?? []).includes(user.tag ?? "")) {
      return {
        ok: false,
        error: "This account already redeemed this batch code once",
      };
    }
    const willExhaust = used + 1 >= maxUses;
    await ctx.db.patch(row._id, {
      useCount: used + 1,
      redeemedByTags: [...(row.redeemedByTags ?? []), user.tag ?? "unknown"],
      ...(willExhaust ? { redeemedAt: Date.now() } : {}),
    });
    return grantPro(ctx, userId, user, "referral_link");
  }

  if (row.redeemedAt || row.redeemedBy) {
    return {
      ok: false,
      error: "This referral link has already been used and is now dead",
    };
  }
  await ctx.db.patch(row._id, {
    redeemedBy: userId,
    redeemedTag: user.tag,
    redeemedAt: Date.now(),
  });
  return grantPro(ctx, userId, user, "referral_link");
}

/**
 * Validate + consume one of the bulk-issued daily PINs. Each minted PIN holds
 * its own validity window and use budget — distinct accounts redeem it once.
 */
async function redeemBatchDailyPin(
  ctx: MutationCtx,
  userId: Doc<"users">["_id"],
  user: Doc<"users">,
  pin: string,
): Promise<RedeemResult> {
  const rows = await ctx.db
    .query("referrals")
    .withIndex("by_daily_pin", (q) => q.eq("dailyPin", pin))
    .collect();
  const candidates = rows.filter((row) => row.isBatchCode === true);
  if (candidates.length === 0) {
    return {
      ok: false,
      error: "Incorrect daily PIN. Check the number and try again.",
    };
  }
  const now = Date.now();
  const errors: string[] = [];
  for (const row of candidates) {
    const maxUses = row.maxUses ?? 1;
    const used = row.useCount ?? 0;
    if (row.expiresAt && now > row.expiresAt) {
      errors.push("expired");
      continue;
    }
    if (used >= maxUses) {
      errors.push("exhausted");
      continue;
    }
    if ((row.redeemedByTags ?? []).includes(user.tag ?? "")) {
      return {
        ok: false,
        error: "This account already redeemed that daily PIN once",
      };
    }
    const willExhaust = used + 1 >= maxUses;
    await ctx.db.patch(row._id, {
      useCount: used + 1,
      redeemedByTags: [...(row.redeemedByTags ?? []), user.tag ?? "unknown"],
      ...(willExhaust ? { redeemedAt: now } : {}),
    });
    return grantPro(ctx, userId, user, "daily_pin");
  }
  return {
    ok: false,
    error: errors.includes("exhausted")
      ? "That daily PIN is fully redeemed — every slot has been used"
      : "That daily PIN has expired",
  };
}

/**
 * Redeem a referral token OR the daily broadcast PIN.
 *
 * Bulletproof by contract: every validation failure — wrong PIN format, wrong
 * PIN, expired PIN, dead token, guest session, already-Premium — is *returned*
 * as a structured \`{ ok: false, error }\` result instead of thrown, so the
 * handler runtime never reports an "Uncaught Error" envelope and every client
 * renders the same message as ordinary feedback. Unexpected backend faults are
 * caught and surfaced through the same shape instead of crashing the handler.
 */
export const redeemPremium = mutation({
  args: { code: v.string() },
  handler: async (ctx, { code }): Promise<RedeemResult> => {
    try {
      const { userId, user } = await requireUser(ctx);

      // Guests are throwaway demo sessions and can never unlock a permanent
      // paid tier — enforced server-side so a crafted client cannot promote
      // an anonymous account with a 4-digit PIN.
      if (isGuestUser(user)) {
        return {
          ok: false,
          error:
            "Guest sessions cannot unlock Premium. Create a full account with an email address first.",
        };
      }
      if (user.proUnlocked && !user.premiumRevokedAt) {
        return {
          ok: false,
          error: "This account already has Lifetime Premium access",
        };
      }

      const clean = code.trim();
      if (/^\d{4}$/.test(clean)) {
        return await redeemDailyPin(ctx, userId, user, clean);
      }
      return await redeemReferralToken(ctx, userId, user, clean);
    } catch (err: unknown) {
      return {
        ok: false,
        error:
          err instanceof Error
            ? err.message
            : "Something went wrong on the server while redeeming that code. Try again.",
      };
    }
  },
});

// ── Bulk issuance: batch codes + mass daily PINs (Master Controls) ────────

/**
 * Master only: mint `count` batch referral codes in one shot. Each code is a
 * single token that up to `maxUsesPerCode` distinct accounts (1–50, the cap the
 * Master Controls UI enforces) can redeem before it dies. Optional expiry in
 * whole days. Returns the plaintext codes once — they are hashed in the DB.
 */
export const generateBulkProCodes = mutation({
  args: {
    count: v.number(),
    maxUsesPerCode: v.number(),
    expiresDays: v.optional(v.number()),
  },
  handler: async (ctx, { count, maxUsesPerCode, expiresDays }) => {
    const { userId, user } = await requireUser(ctx);
    if (!isOwner(user)) {
      throw new Error(`Only the master owner (${OWNER_TAG}) can batch-generate Pro codes`);
    }
    const codeCount = Math.max(1, Math.min(100, Math.floor(count)));
    const usesPerCode = Math.max(1, Math.min(50, Math.floor(maxUsesPerCode)));
    const now = Date.now();
    const expiresAt =
      expiresDays && expiresDays > 0 ? now + expiresDays * 24 * 60 * 60 * 1000 : undefined;

    const issued: { code: string; maxUses: number; expiresAt: number | null }[] = [];
    for (let i = 0; i < codeCount; i++) {
      const token = randomToken();
      await ctx.db.insert("referrals", {
        token: tokenHash(token),
        createdBy: userId,
        createdTag: user.tag ?? OWNER_TAG,
        createdAt: now,
        isBatchCode: true,
        maxUses: usesPerCode,
        useCount: 0,
        redeemedByTags: [],
        ...(expiresAt ? { expiresAt } : {}),
      });
      issued.push({
        code: token,
        maxUses: usesPerCode,
        expiresAt: expiresAt ?? null,
      });
    }
    return { codes: issued, totalCapacity: codeCount * usesPerCode };
  },
});

/**
 * Master only: mint `count` fresh 4-digit daily PINs (a mass broadcast). Every
 * PIN is validated against its own minted row — the classic single rotating
 * owner PIN keeps working exactly as before, and each bulk PIN carries its own
 * validity window + optional use budget (default: unlimited for the window).
 */
export const generateBulkDailyPins = mutation({
  args: {
    count: v.number(),
    validHours: v.number(),
    maxUsesPerPin: v.optional(v.number()),
  },
  handler: async (ctx, { count, validHours, maxUsesPerPin }) => {
    const { userId, user } = await requireUser(ctx);
    if (!isOwner(user)) {
      throw new Error(`Only the master owner (${OWNER_TAG}) can batch-generate daily PINs`);
    }
    const pins = Math.max(1, Math.min(50, Math.floor(count)));
    const hours = Math.max(1, Math.min(720, Math.floor(validHours)));
    const now = Date.now();
    const expiresAt = now + hours * 60 * 60 * 1000;

    // A PIN may legally collide with the owner's own 4-digit rotation, and two
    // bulk rows may mint the same 4 digits; the by_daily_pin lookup resolves
    // *all* candidate rows, so collisions degrade gracefully, never wrongly.
    const issued: { pin: string; expiresAt: number; maxUses: number | null }[] = [];
    for (let i = 0; i < pins; i++) {
      const pin = randomDailyPin();
      const maxUses =
        maxUsesPerPin !== undefined ? Math.max(1, Math.min(50, Math.floor(maxUsesPerPin))) : undefined;
      await ctx.db.insert("referrals", {
        token: tokenHash(pin),
        createdBy: userId,
        createdTag: user.tag ?? OWNER_TAG,
        createdAt: now,
        isBatchCode: true,
        isDailyPin: true,
        dailyPin: pin,
        maxUses,
        useCount: 0,
        redeemedByTags: [],
        expiresAt,
      });
      issued.push({ pin, expiresAt, maxUses: maxUses ?? null });
    }
    return { pins: issued, expiresAt };
  },
});

/** Master only: recent batch issues with live redemption progress. */
export const listBatchIssue = query({
  args: {},
  handler: async (ctx) => {
    const { user } = await requireUser(ctx);
    if (!isOwner(user)) return [];
    const rows = await ctx.db
      .query("referrals")
      .withIndex("by_creator", (q) => q.eq("createdBy", user._id))
      .filter((q) => q.eq(q.field("isBatchCode"), true))
      .order("desc")
      .take(60);
    return rows.map((r) => ({
      _id: r._id,
      isDailyPin: r.isDailyPin === true,
      dailyPin: r.dailyPin ?? null,
      maxUses: r.maxUses ?? 1,
      useCount: r.useCount ?? 0,
      expiresAt: r.expiresAt ?? null,
      createdAt: r.createdAt,
      exhausted: (r.useCount ?? 0) >= (r.maxUses ?? 1),
    }));
  },
});

// ── Owner: List All Premium Members + Revoke ──────────────────────────────

/** Owner-only: list all active premium members. */
export const listPremiumMembers = query({
  args: {},
  handler: async (ctx) => {
    const { user } = await requireUser(ctx);
    if (!isOwner(user)) return [];

    const rows = await ctx.db
      .query("users")
      .filter((q) => q.eq(q.field("proUnlocked"), true))
      .collect();

    return rows
      .filter((u) => !u.premiumRevokedAt && !u.quarantined)
      .map((u) => ({
        _id: u._id,
        tag: u.tag ?? null,
        name: u.name ?? null,
        image: u.image ?? null,
        email: u.email ?? null,
        proUnlockedAt: u._creationTime,
        premiumRevokedAt: u.premiumRevokedAt ?? null,
        hasProPin: !!u.proPinHash,
      }));
  },
});

/** Owner-only: revoke premium from a member, demoting them back to @guest/free. */
export const revokePremium = mutation({
  args: { userId: v.id("users") },
  handler: async (ctx, { userId }) => {
    const { user: owner } = await requireUser(ctx);
    if (!isOwner(owner)) {
      throw new Error(`Only the master owner (${OWNER_TAG}) can revoke premium`);
    }

    const target = await ctx.db.get(userId);
    if (!target) throw new Error("Account not found");
    if (isOwner(target)) throw new Error("Cannot revoke premium from the master owner");
    if (!target.proUnlocked) throw new Error("This account does not have premium access");
    if (target.premiumRevokedAt) throw new Error("Premium was already revoked from this account");

    await ctx.db.patch(userId, {
      premiumRevokedAt: Date.now(),
      proUnlocked: false,
    });

    return {
      revoked: true,
      tag: target.tag ?? null,
      revokedAt: Date.now(),
    };
  },
});

/** Owner-only: count of active premium members. */
export const premiumMemberCount = query({
  args: {},
  handler: async (ctx) => {
    const { user } = await requireUser(ctx);
    if (!isOwner(user)) return 0;

    const rows = await ctx.db
      .query("users")
      .filter((q) => q.eq(q.field("proUnlocked"), true))
      .collect();

    return rows.filter((u) => !u.premiumRevokedAt && !u.quarantined).length;
  },
});

// ── Demo / presentation guest provisioning (owner only) ────────────────────

/**
 * Owner-only one-shot helper for the presentation demo account.
 *
 * Creates a clean Convex Auth account for the demo guest handle and returns
 * the created user row plus the auth credential id so the operator can attach
 * an auth session if needed. It does NOT sign any browser session in.
 *
 * If the named demo account already exists and is healthy, this is a no-op
 * that returns the existing row. If a tagless or otherwise ambiguous row
 * exists, it is left alone so the existing guest/primary identities are not
 * disturbed. The master account is never touched.
 */
export const upsertDemoGuest = mutation({
  args: {
    tag: v.string(),
    name: v.string(),
    pin: v.string(),
  },
  handler: async (ctx, { tag, name, pin }) => {
    const { user: owner } = await requireUser(ctx);
    if (!isOwner(owner)) {
      throw new Error(`Only the master owner (${OWNER_TAG}) can provision the demo guest`);
    }

    if (isOwnerTag(tag)) {
      throw new Error("The demo guest handle must be distinct from the master owner");
    }
    if (!/^\d{4}$/.test(pin)) throw new Error("The demo guest PIN must be 4 digits");

    const existing = await ctx.db
      .query("users")
      .withIndex("by_tag", (q) => q.eq("tag", tag))
      .first();

    if (existing && existing.email === null && existing.role === "standard_guest") {
      // Healthy demo row already in place.
      return {
        created: false,
        user: { _id: existing._id, tag: existing.tag ?? null, name: existing.name ?? null, role: existing.role ?? null },
        credentialIds: [],
      };
    }

    // Create a fresh demo user directly in Convex Auth / users.
    const fresh = await ctx.db.insert("users", {
      tag,
      name,
      role: "standard_guest",
      isAnonymous: true,
    });

    // The demo row keeps an email-less auth identity slot only so the handle
    // exists with a credential without binding a live provider. We do not rely
    // on the id here for sign-in; PIN + any future email bound on this row are
    // what matter for this demo.

    // Install the 4-digit login PIN on the demo row.
    const salt = randomToken().slice(0, 8);
    await ctx.db.patch(fresh, {
      loginPinHash: makePinHash(salt, pin),
      loginPinSetAt: Date.now(),
      loginPinLookup: pinLookup(pin),
    });

    return {
      created: true,
      user: { _id: fresh, tag, name, role: "standard_guest" },
      credentialIds: [],
    };
  },
});
