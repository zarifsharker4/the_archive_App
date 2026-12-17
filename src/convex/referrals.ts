import { sha256 } from "@oslojs/crypto/sha2";
import { v } from "convex/values";
import { Doc, Id, TableNames } from "./_generated/dataModel";
import {
  internalMutation,
  mutation,
  query,
  type MutationCtx,
} from "./_generated/server";
import { entitlementOf, type ProMode } from "../lib/entitlements";
import {
  OWNER_EMAIL,
  OWNER_EMAILS,
  OWNER_TAG,
  SECONDARY_OWNER_TAG,
  findOwnerUser,
  isCanonicalOwnerTag,
  isGuestUser,
  isOwnerEmail,
  isOwnerTag,
  makePinHash,
  pinHashMatches,
  pinLookup,
  requireUser,
} from "./util";

/**
 * The one and only Dungeon Master tag — full admin rights live here.
 *
 * The constant and the case-insensitive matcher are defined in `util.ts`, the
 * module every backend file already imports, and re-exported here because most
 * call sites import the tag from this module.
 */
export { OWNER_EMAIL, OWNER_TAG };

/**
 * The Dungeon Master's addresses live in `util.ts` (`OWNER_EMAILS`) beside
 * `isOwnerTag`, so the client mirror (`src/lib/owner.ts`) and every backend
 * promotion path agree on one list. A session whose Google/GitHub identity
 * carries one of them is promoted to Dungeon Master automatically, so the owner
 * is never asked to claim a @tag.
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
  // Canonical handles only: the second master's `@Hawkins_Master` row owns its
  // own handle and must never be released by the primary signing in.
  const holders = all.filter((u) => isCanonicalOwnerTag(u.tag));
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

/** Give one user row its Dungeon Master role and tag. Shared by every path. */
async function grantOwner(
  ctx: MutationCtx,
  userId: Id<"users">,
  user: Doc<"users">,
): Promise<{ granted: boolean; released: string | null }> {
  if (isOwnerTag(user.tag) && user.role === "master_owner") {
    return { granted: true, released: null };
  }

  // An owner address is trusted by the backend, so mark it verified. That is
  // what lets a later Google sign-in link into this row by email instead of
  // creating a duplicate master account.
  const verifiedPatch = user.emailVerificationTime
    ? {}
    : { emailVerificationTime: Date.now() };

  // The primary inbox owns the canonical `@Zarif_Sarker` row.
  if ((user.email ?? "").trim().toLowerCase() === OWNER_EMAIL) {
    const released = await takeOwnerTag(ctx, userId);
    if (Object.keys(verifiedPatch).length > 0) {
      await ctx.db.patch(userId, verifiedPatch);
    }
    return { granted: true, released };
  }

  // The second authorized inbox gets its own owner handle. Sharing
  // `@Zarif_Sarker` would make the two master accounts steal the tag (and
  // therefore each other's records) on every sign-in.
  const holder = await ctx.db
    .query("users")
    .withIndex("by_tag", (q) => q.eq("tag", SECONDARY_OWNER_TAG))
    .first();
  if (holder && holder._id !== userId) {
    await ctx.db.patch(holder._id, {
      tag: `@released_owner_${String(holder._id).slice(-6)}`,
      ...(holder.role === "master_owner" ? { role: "user" } : {}),
    });
  }

  await ctx.db.patch(userId, {
    role: "master_owner",
    quarantined: false,
    ...verifiedPatch,
    ...(isOwnerTag(user.tag) ? {} : { tag: SECONDARY_OWNER_TAG }),
  });
  return { granted: true, released: null };
}

/** Promote the signed-in session to Dungeon Master when its verified email is the
 * master address. Safe to call after every sign-in: it is a no-op for every
 * other account.
 */
export const ensureMasterOwner = mutation({
  args: {},
  handler: async (ctx) => {
    const { userId, user } = await requireUser(ctx);
    if (!isOwnerEmail(user.email)) {
      return { granted: false, released: null };
    }
    return grantOwner(ctx, userId, user);
  },
});

/** Promote one user row by id (used by the A_ccount / Vecna sign-in path). */
export const promoteOwnerById = internalMutation({
  args: { userId: v.id("users") },
  handler: async (ctx, { userId }) => {
    const user = await ctx.db.get(userId);
    if (!user || !isOwnerEmail(user.email)) {
      return { granted: false, released: null };
    }
    return grantOwner(ctx, userId, user);
  },
});

export function isOwner(user: Doc<"users">): boolean {
  // Case-insensitive on purpose — see `isOwnerTag` in util.ts. A case-sensitive
  // compare denied the real owner every admin surface in the app.
  return isOwnerTag(user.tag);
}

/**
 * Enforce "one Dungeon Master row, and only the authorized addresses" on
 * existing data.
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
    const users = await ctx.db.query("users").collect();
    const hasMasterEmail = (user: Doc<"users">) => isOwnerEmail(user.email);

    const candidates = users.filter(
      (user) => isOwnerTag(user.tag) || user.role === "master_owner",
    );

    // Preferred keeper: an owner handle *and* one of the authorized addresses.
    // Then an authorized address with any handle, then the canonical owner
    // handle. Nothing else is ever promoted.
    const keeper =
      candidates.find((user) => isOwnerTag(user.tag) && hasMasterEmail(user)) ??
      candidates.find(hasMasterEmail) ??
      candidates.find((user) => isOwnerTag(user.tag)) ??
      null;

    if (!keeper) {
      return {
        keeper: null,
        demoted: [],
        note: `No account is bound to ${OWNER_EMAILS.join(
          " or ",
        )} — nothing changed. Sign in with one of those addresses first.`,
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
          ? "Demoted every other owner row; the Dungeon Master role now belongs to " +
            OWNER_EMAILS.join(" and ") +
            "."
          : `Dungeon Master role confirmed for ${OWNER_EMAILS.join(" and ")}.`,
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

    // Email credentials belong to the Brevo 6-digit code now: a verified
    // the Firebase bridge links the verified Google/GitHub address to this row through `shouldLinkViaEmail`, so
    // there is no server-side credential to pre-bind here.
    if (email) bound.push(`email:${email}`);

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
 * (`ensureMasterOwner`) it lands straight on Dungeon Master.
 */
export const purgeAccountByEmail = internalMutation({
  args: { email: v.string() },
  handler: async (ctx, { email }) => {
    const clean = email.trim().toLowerCase();
    if (!clean.includes("@")) throw new Error("Not an email address");

    const all: Doc<"users">[] = await ctx.db.query("users").collect();
    // Every row whose user.email matches the address.
    const victims = all.filter((u) => (u.email ?? "").trim().toLowerCase() === clean);

    let rowsDeleted = 0;
    const purgedIds: string[] = [];
    for (const victim of victims) {
      rowsDeleted += await sweepUserRows(ctx, victim._id);
      // sweepUserRows deletes authAccounts + authSessions + the user row.
      purgedIds.push(String(victim._id));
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

/**
 * True while a stored Premium grant is still valid. An absent `proExpiresAt`
 * means the grant never lapses (permanent links and the owner's own key); a Pro
 * PIN sets it to the end of the window it was minted with.
 */
export function proActive(
  proExpiresAt: number | undefined,
  now = Date.now(),
): boolean {
  return proExpiresAt === undefined || proExpiresAt > now;
}

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * End of the current UTC day, exclusive (midnight UTC next day).
 *
 * Temporary Pro from a One-Time / Daily PIN is day-scoped: it never rolls into
 * tomorrow, so an expired grant automatically resolves back to Standard the
 * moment the server reads the row after midnight UTC. Convex queries do not
 * fire on the clock, so the client also ticks locally at `proExpiresAt`.
 */
export function endOfUtcDay(now = Date.now()): number {
  const date = new Date(now);
  return Date.UTC(
    date.getUTCFullYear(),
    date.getUTCMonth(),
    date.getUTCDate() + 1,
  );
}

export function tierOf(user: {
  tag?: string;
  isAnonymous?: boolean;
  isSecondaryOwner?: boolean;
  role?: string;
  proUnlocked?: boolean;
  premiumRevokedAt?: number;
  proExpiresAt?: number;
}): AccountTier {
  // A guest session may hold a day-scoped PIN grant, but never a permanent
  // One-Time Link grant (redemption enforces that server-side).
  if (isGuestUser(user)) {
    const temporaryGuestPro =
      !!user.proUnlocked &&
      !user.premiumRevokedAt &&
      typeof user.proExpiresAt === "number" &&
      proActive(user.proExpiresAt);
    return temporaryGuestPro ? "pro" : "free";
  }
  if (isOwnerTag(user.tag)) return "master";
  if (user.isSecondaryOwner || user.role === "secondary_owner") return "co-owner";
  if (user.premiumRevokedAt) return "free";
  if (user.proUnlocked && proActive(user.proExpiresAt)) return "pro";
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
    // Guests may hold a temporary PIN grant; a stale permanent guest grant is
    // ignored by `entitlementOf`, which requires an expiry for guest access.
    const guest = isGuestUser(user);
    const entitlement = entitlementOf(user);
    const premium = entitlement.isPremium;
    return {
      ownerId: user._id,
      tag: user.tag ?? null,
      isOwner: isOwner(user),
      isGuest: guest,
      tier: tierOf(user),
      isSecondaryOwner: tierOf(user) === "co-owner",
      hasProPin: !!user.proPinHash,
      // `proUnlocked` keeps its legacy meaning for older screens: a live grant.
      proUnlocked: premium || isOwner(user),
      isPremium: premium,
      // Effective access: entitled *and* currently in Premium mode.
      isProActive: entitlement.isPro,
      isTemporary: entitlement.isTemporary,
      proMode: entitlement.proMode,
      proSource: entitlement.source,
      // End of a temporary PIN grant; null means permanent / owner access.
      proExpiresAt: premium && !isOwner(user) ? (user.proExpiresAt ?? null) : null,
      hasDailyPin: !!user.dailyPinHash,
      dailyPinLastRotated: user.dailyPinLastRotated ?? null,
    };
  },
});

/**
 * Persist the Standard <-> Premium switch for the signed-in account.
 *
 * Selecting Premium requires a live grant (permanent link, active PIN window
 * or owner). Selecting Standard keeps the grant but parks the Pro toolset, so
 * a member can browse the free product without losing their entitlement.
 * Returns a structured result instead of throwing so the switcher can render
 * the reason inline.
 */
export const setProMode = mutation({
  args: { mode: v.union(v.literal("standard"), v.literal("premium")) },
  handler: async (
    ctx,
    { mode },
  ): Promise<
    | { ok: true; mode: ProMode }
    | { ok: false; error: string }
  > => {
    const { userId, user } = await requireUser(ctx);
    const entitlement = entitlementOf(user);
    if (mode === "premium" && !entitlement.isEntitled) {
      return {
        ok: false,
        error: isGuestUser(user)
          ? "Guest sessions need today's One-Time / Daily PIN before Premium can be selected."
          : "No active Pro entitlement on this account. Redeem a One-Time Link or today's PIN first.",
      };
    }
    await ctx.db.patch(userId, { proMode: mode });
    return { ok: true, mode };
  },
});

/** The Dungeon Master tag carries full admin rights. */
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
      throw new Error(`Only the Dungeon Master (${OWNER_TAG}) can reset account PINs`);
    }
    const target = await ctx.db.get(userId);
    if (!target) throw new Error("Account not found");
    if (isOwner(target)) {
      throw new Error("Refusing to reset the Dungeon Master's own PINs");
    }

    const patch: Partial<Doc<"users">> = {};
    if (what === "login" || what === "all") {
      patch.loginPinHash = undefined;
      patch.loginPinSetAt = undefined;
    }
    if (what === "pro" || what === "all") {
      patch.proPinHash = undefined;
      patch.proUnlocked = false;
      patch.proExpiresAt = undefined;
      patch.proMode = undefined;
      patch.proSource = undefined;
      patch.proGrantedAt = undefined;
    }
    await ctx.db.patch(userId, patch);
    return { ok: true, cleared: what, targetTag: target.tag ?? null };
  },
});

// ── Pro issuance: permanent One-Time Links vs day-scoped PINs ─────────────
//
// The Pro model has exactly two issuance workflows and they never share a
// mutation, a row shape or a rule:
//
//   1. **Permanent One-Time Link** — `generateReferral` (and the Co-Owner
//      variant in `secondary.ts`). One opaque 48-hex token, single use, grants
//      lifetime Premium and is dead the instant it is redeemed.
//   2. **Day-scoped One-Time / Daily PIN** — `generateProPin`,
//      `generateDailyPin`. Four digits, redeemable inside its own window, and
//      every redemption grants Pro only until the end of that recipient's UTC
//      day (`endOfUtcDay`), guest sessions included.
//
// There is deliberately **no monthly quota, cap or period counter** anywhere in
// this file. Generation and redemption are limited only by the rules above
// (single use for a link, expiry window for a PIN, one live grant per
// account). Any message shown to a member must describe those rules — never a
// monthly allowance, because none exists.

// ── Singular Referral Link (one-on-one sharing) ────────────────────────────

/** Owner-only: generate the next single-use referral token. */
export const generateReferral = mutation({
  args: {},
  handler: async (ctx) => {
    const { userId, user } = await requireUser(ctx);
    if (!isOwner(user)) {
      throw new Error(`Only the Dungeon Master (${OWNER_TAG}) can generate referral tokens`);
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
    // Permanent links only: the table also holds 4-digit PIN rows, and mixing
    // them into the link history is exactly the ambiguity this split removes.
    return rows
      .filter((r) => r.isDailyPin !== true && r.isBatchCode !== true)
      .map((r) => ({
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
      throw new Error(`Only the Dungeon Master (${OWNER_TAG}) can generate the daily PIN`);
    }

    const now = Date.now();
    const lastRotated = user.dailyPinLastRotated ?? 0;
    // Every explicit call mints a fresh broadcast PIN. The PIN itself stays
    // valid for 24 hours; access granted by redeeming it is day-scoped.
    const pin = randomDailyPin();
    const dayEnd = endOfUtcDay(now);
    await ctx.db.patch(userId, {
      dailyPinHash: makeDailyPinHash(pin),
      dailyPinLastRotated: now,
    });

    const existingDaily = await ctx.db
      .query("referrals")
      .withIndex("by_daily_pin", (q) => q.eq("dailyPin", pin))
      .first();

    if (!existingDaily) {
      await ctx.db.insert("referrals", {
        token: tokenHash(pin),
        createdBy: userId,
        createdTag: user.tag ?? OWNER_TAG,
        createdAt: now,
        isDailyPin: true,
        dailyPin: pin,
        // The PIN can be shared into tomorrow, but every redemption grants
        // only the remainder of that recipient's UTC day.
        expiresAt: now + DAY_MS,
      });
    }

    return {
      pin,
      expiresAt: now + DAY_MS,
      grantsUntil: dayEnd,
      rotated: lastRotated > 0,
    };
  },
});

/** Get the current daily PIN state (owner-only). */
export const getDailyPinState = query({
  args: {},
  handler: async (ctx) => {
    const { user } = await requireUser(ctx);
    if (!isOwner(user)) return null;

    const now = Date.now();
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
  | {
      ok: true;
      method: "daily_pin" | "referral_link";
      needsPinSetup?: boolean;
      /** Absolute end of a temporary grant; absent means lifetime access. */
      expiresAt?: number;
    }
  | { ok: false; error: string };

/** Grant Pro on the caller's row (clearing any stale revocation marker). */
async function grantPro(
  ctx: MutationCtx,
  userId: Doc<"users">["_id"],
  method: "daily_pin" | "referral_link",
  expiresAt: number | undefined,
  source: "link" | "pin",
): Promise<RedeemResult> {
  const now = Date.now();
  await ctx.db.patch(userId, {
    proUnlocked: true,
    premiumRevokedAt: undefined,
    // A permanent One-Time Link clears any expiry left behind by an earlier
    // PIN grant; a day-scoped PIN writes its absolute end instead.
    proExpiresAt: expiresAt,
    // A successful redemption always returns the account to Premium mode so
    // the unlocked tools are immediately visible.
    proMode: "premium",
    proSource: source,
    proGrantedAt: now,
  });
  // `needsPinSetup` is permanently deprecated: the secondary Pro-PIN barrier
  // was removed from the Pro model, so nothing ever needs setting after a
  // redemption — the field stays false purely for old-client compatibility.
  return { ok: true, method, needsPinSetup: false, expiresAt };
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
  const rotationEnd = (owner.dailyPinLastRotated ?? 0) + DAY_MS;
  // Day-scoped: the grant never outlives the current UTC day, even when the
  // PIN's own 24-hour rotation window reaches into tomorrow.
  const expiresAt = Math.min(rotationEnd, endOfUtcDay(now));
  if (now >= expiresAt) {
    return {
      ok: false,
      error: "The daily PIN has expired. Ask the owner for today's PIN.",
    };
  }
  if (!pinHashMatches(owner.dailyPinHash, pin)) {
    // Not the owner's rotating PIN: try a minted One-Time PIN.
    return redeemIssuedPin(ctx, userId, user, pin);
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
  return grantPro(ctx, userId, "daily_pin", expiresAt, "pin");
}

/**
 * Validate + consume a referral token.
 *
 * The singular one-on-one link: it dies on first redemption. Rows minted by
 * the retired batch forge are still honoured, so links already shared before
 * that feature was removed keep working.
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
  // Permanent / lifetime: a consumed One-Time Link never expires and can never
  // be replayed because the row is dead from this point on.
  return grantPro(ctx, userId, "referral_link", undefined, "link");
}

/**
 * Validate + consume a minted Pro PIN: one row, one validity window, one use.
 *
 * Legacy multi-use rows from the retired batch forge are still honoured (the
 * use budget is read from the row), so any code already sent out keeps working.
 */
async function redeemIssuedPin(
  ctx: MutationCtx,
  userId: Doc<"users">["_id"],
  user: Doc<"users">,
  pin: string,
): Promise<RedeemResult> {
  const rows = await ctx.db
    .query("referrals")
    .withIndex("by_daily_pin", (q) => q.eq("dailyPin", pin))
    .collect();
  const candidates = rows.filter((row) => row.isDailyPin === true);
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
    // Day-scoped: the account keeps Pro until the end of the UTC day it
    // redeemed the PIN on (or the PIN's own window, if that ends sooner).
    const expiresAt = Math.min(
      row.expiresAt ?? endOfUtcDay(now),
      endOfUtcDay(now),
    );
    if (expiresAt <= now) {
      errors.push("expired");
      continue;
    }
    const willExhaust = used + 1 >= maxUses;
    await ctx.db.patch(row._id, {
      useCount: used + 1,
      redeemedByTags: [...(row.redeemedByTags ?? []), user.tag ?? "unknown"],
      ...(willExhaust ? { redeemedAt: now } : {}),
    });
    return grantPro(ctx, userId, "daily_pin", expiresAt, "pin");
  }
  return {
    ok: false,
    error: errors.includes("exhausted")
      ? "That Pro PIN has already been used"
      : "That Pro PIN has expired — ask the owner for a fresh one",
  };
}

/**
 * Normalise whatever a member pasted into a redeemable code.
 *
 * The single most common failure was never a cap or a quota: people copied the
 * whole `https://…/unlock?token=…` link out of the message the Dungeon Master
 * sent, pasted it into the token field, and the backend rejected it as an
 * invalid format. Accepting the link, the `?token=`/`?code=` query value and the
 * bare 48-hex token makes every sensible paste work while leaving validation
 * (single use, dead rows, guest rules) untouched.
 */
export function normalizeRedeemCode(raw: string): string {
  const value = raw.trim();
  if (!value) return "";
  // A 4-digit PIN is already the canonical form.
  if (/^\d{4}$/.test(value)) return value;
  const query = value.match(/(?:token|code)=([0-9a-fA-F]{48})/);
  if (query) return query[1].toLowerCase();
  const plain = value.split(/[?#]/)[0];
  if (/^[0-9a-f]{48}$/i.test(plain)) return plain.toLowerCase();
  // Trailing path segment: https://host/unlock/<token>
  const tail = plain.split("/").filter(Boolean).pop() ?? "";
  if (/^[0-9a-f]{48}$/i.test(tail)) return tail.toLowerCase();
  return value;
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
      const clean = normalizeRedeemCode(code);
      const isPin = /^\d{4}$/.test(clean);

      if (!clean) {
        return {
          ok: false,
          error: "Enter a One-Time Link or today's 4-digit One-Time / Daily PIN.",
        };
      }

      // Guests may redeem a day-scoped PIN so a group can share temporary Pro
      // with a guest session. A permanent One-Time Link is deliberately not
      // grantable to a throwaway identity that is deleted when the tab closes.
      if (isGuestUser(user) && !isPin) {
        return {
          ok: false,
          error:
            "A permanent One-Time Link needs a full account. Guest sessions can redeem today's 4-digit One-Time / Daily PIN for temporary Pro.",
        };
      }
      // Only a *permanent* grant blocks a new redemption. A member holding a
      // day-scoped PIN may still burn a One-Time Link to make the access
      // lifetime: the link is consumed once and the grant is upgraded, which is
      // exactly what a permanent link is for. A lapsed or stale grant never
      // blocks anything.
      const entitlement = entitlementOf(user);
      const holdsPermanentGrant =
        entitlement.isEntitled && !entitlement.isTemporary;
      if (holdsPermanentGrant) {
        return {
          ok: false,
          error: "This account already holds permanent Premium access.",
        };
      }
      if (isPin && entitlement.isEntitled) {
        return {
          ok: false,
          error:
            "This account already has temporary Pro for today — it ends at midnight UTC.",
        };
      }

      if (isPin) {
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

// ── Pro PIN (single, direct) ───────────────────────────────────────────────

/**
 * Master only: mint ONE Pro PIN that grants Premium the moment it is redeemed.
 *
 * This is the original, simple workflow — no batches, no counts, no per-user
 * administration. The owner picks how long the PIN stays valid (1 day by
 * default) and sends those four digits to one person. The PIN is single-use:
 * the first account to redeem it gets Premium and the PIN dies.
 */
export const generateProPin = mutation({
  args: { validHours: v.optional(v.number()) },
  handler: async (ctx, { validHours }) => {
    const { userId, user } = await requireUser(ctx);
    if (!isOwner(user)) {
      throw new Error(`Only the Dungeon Master (${OWNER_TAG}) can generate a Pro PIN`);
    }
    // `validHours` is how long the PIN stays *redeemable* — it is never a
    // monthly allowance and no counter limits how many PINs can be minted. The
    // ceiling simply keeps a shareable code from living longer than a month.
    const hours = Math.max(1, Math.min(24 * 30, Math.floor(validHours ?? 24)));
    const now = Date.now();
    const expiresAt = now + hours * 60 * 60 * 1000;

    // A 4-digit PIN may collide with another live PIN; the redemption lookup
    // resolves every candidate row, so a collision degrades gracefully.
    const pin = randomDailyPin();
    await ctx.db.insert("referrals", {
      token: tokenHash(pin),
      createdBy: userId,
      createdTag: user.tag ?? OWNER_TAG,
      createdAt: now,
      isDailyPin: true,
      dailyPin: pin,
      durationHours: hours,
      maxUses: 1,
      useCount: 0,
      redeemedByTags: [],
      expiresAt,
    });
    return { pin, expiresAt, validHours: hours };
  },
});

/** Master only: the most recent Pro PINs with their real redemption status. */
export const listProPins = query({
  args: {},
  handler: async (ctx) => {
    const { user } = await requireUser(ctx);
    if (!isOwner(user)) return [];
    const rows = await ctx.db
      .query("referrals")
      .withIndex("by_creator", (q) => q.eq("createdBy", user._id))
      .filter((q) => q.eq(q.field("isDailyPin"), true))
      .order("desc")
      .take(8);
    const now = Date.now();
    return rows
      .filter((r) => r.isBatchCode !== true)
      .map((r) => ({
        _id: r._id,
        pin: r.dailyPin ?? null,
        createdAt: r.createdAt,
        expiresAt: r.expiresAt ?? null,
        usedBy: r.redeemedTag ?? null,
        expired: !!r.expiresAt && now > r.expiresAt,
        used: !!r.redeemedBy || (r.useCount ?? 0) > 0,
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
      .filter((u) => !u.premiumRevokedAt && !u.quarantined && proActive(u.proExpiresAt))
      .map((u) => ({
        _id: u._id,
        tag: u.tag ?? null,
        name: u.name ?? null,
        image: u.image ?? null,
        email: u.email ?? null,
        proUnlockedAt: u.proGrantedAt ?? u._creationTime,
        premiumRevokedAt: u.premiumRevokedAt ?? null,
        hasProPin: !!u.proPinHash,
        isTemporary: typeof u.proExpiresAt === "number",
        proExpiresAt: u.proExpiresAt ?? null,
        proSource: u.proSource ?? null,
      }));
  },
});

/** Owner-only: revoke premium from a member, demoting them back to @guest/free. */
export const revokePremium = mutation({
  args: { userId: v.id("users") },
  handler: async (ctx, { userId }) => {
    const { user: owner } = await requireUser(ctx);
    if (!isOwner(owner)) {
      throw new Error(`Only the Dungeon Master (${OWNER_TAG}) can revoke premium`);
    }

    const target = await ctx.db.get(userId);
    if (!target) throw new Error("Account not found");
    if (isOwner(target)) throw new Error("Cannot revoke premium from the Dungeon Master");
    if (!target.proUnlocked) throw new Error("This account does not have premium access");
    if (target.premiumRevokedAt) throw new Error("Premium was already revoked from this account");

    await ctx.db.patch(userId, {
      premiumRevokedAt: Date.now(),
      proUnlocked: false,
      proExpiresAt: undefined,
      proMode: undefined,
      proSource: undefined,
      proGrantedAt: undefined,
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

    return rows.filter((u) => !u.premiumRevokedAt && !u.quarantined && proActive(u.proExpiresAt)).length;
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
      throw new Error(`Only the Dungeon Master (${OWNER_TAG}) can provision the demo guest`);
    }

    if (isOwnerTag(tag)) {
      throw new Error("The demo guest handle must be distinct from the Dungeon Master");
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
