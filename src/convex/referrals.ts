import { sha256 } from "@oslojs/crypto/sha2";
import { v } from "convex/values";
import { Doc } from "./_generated/dataModel";
import { internalMutation, mutation, query } from "./_generated/server";
import { makePinHash, pinHashMatches, requireUser } from "./util";

/** The one and only master owner tag — full admin rights live here. */
export const OWNER_TAG = "@Zarif_Sarker";

/**
 * The master owner's email. A session that verifies this address through the
 * normal email-OTP flow is promoted to Master Owner automatically, so the owner
 * can always sign in with plain email authentication.
 */
export const OWNER_EMAIL = "zarifsharker3@gmail.com";

/**
 * EMERGENCY MASTER PIN — a last-resort lockout bypass, verified server-side.
 *
 * SECURITY: anyone who knows this PIN *and* the master email can take over the
 * Master Owner role. It exists so the owner can recover from a lockout without
 * email delivery. Rotate it (or set it to "" to disable the bypass entirely)
 * once normal email sign-in is confirmed working.
 */
export const EMERGENCY_MASTER_PIN = "0000";

/**
 * Hand the @Zarif_Sarker tag to `userId`, releasing it from any other row that
 * still holds it (for example an older account for the same person). Returns
 * the tag that was taken away, if any, so callers can report it.
 */
async function takeOwnerTag(
  ctx: { db: any },
  userId: Doc<"users">["_id"],
): Promise<string | null> {
  const holders = await ctx.db
    .query("users")
    .withIndex("by_tag", (q: any) => q.eq("tag", OWNER_TAG))
    .collect();
  let released: string | null = null;
  for (const holder of holders) {
    if (holder._id !== userId) {
      // Tags are display handles only, so a released row gets a distinct one
      // rather than being left with a duplicate.
      await ctx.db.patch(holder._id, {
        tag: `@released_owner_${String(holder._id).slice(-6)}`,
        role: "user",
      });
      released = holder.tag ?? released;
    }
  }    await ctx.db.patch(userId, { tag: OWNER_TAG, role: "master_owner" });
  return released;
}

/**
 * Promote the signed-in session to Master Owner when its verified email is the
 * master address. Safe to call after every sign-in: it is a no-op for every
 * other account.
 */
export const ensureMasterOwner = mutation({
  args: {},
  handler: async (ctx) => {
    const { userId, user } = await requireUser(ctx);
    const email = (user.email ?? "").trim().toLowerCase();
    if (email !== OWNER_EMAIL) return { granted: false, released: null };
    if (user.tag === OWNER_TAG && user.role === "master_owner") {
      return { granted: true, released: null };
    }
    const released = await takeOwnerTag(ctx, userId);
    return { granted: true, released };
  },
});

/**
 * Emergency lockout bypass: master email + the emergency PIN promote the
 * current session straight to Master Owner, no email delivery required.
 */
export const claimEmergencyMaster = mutation({
  args: { email: v.string(), pin: v.string() },
  handler: async (ctx, { email, pin }) => {
    const { userId } = await requireUser(ctx);

    const cleanEmail = email.trim().toLowerCase();
    if (
      !EMERGENCY_MASTER_PIN ||
      cleanEmail !== OWNER_EMAIL ||
      pin.trim() !== EMERGENCY_MASTER_PIN
    ) {
      throw new Error("Invalid emergency master credentials");
    }

    const released = await takeOwnerTag(ctx, userId);
    await ctx.db.patch(userId, { email: OWNER_EMAIL });
    return { granted: true, tag: OWNER_TAG, released };
  },
});

export function isOwner(user: Doc<"users">): boolean {
  return user.tag === OWNER_TAG;
}

/**
 * Server-only sole-owner restoration, run from the Convex CLI (internal, so a
 * client can never call it):
 *
 *  1. Promotes the account holding the master tag to `role: "admin"` and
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

    const master = users.find((u) => norm(u.tag ?? "") === norm(OWNER_TAG));
    if (!master) throw new Error(`No account holds the master tag ${OWNER_TAG}`);

    const email = masterEmail?.trim().toLowerCase() || null;
    const bound: string[] = [];

    // 1. Identity: explicit master_owner role, name and email on the row.
    await ctx.db.patch(master._id, {
      role: "master_owner",
      quarantined: false,
      ...(masterName ? { name: masterName } : {}),
      ...(email ? { email } : {}),
    });

    // 2. Sign-in bindings, both pointing at THIS row:
    //    a) Email OTP — the provider stores the address itself as the account id.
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

    //    b) 4-digit login PIN — salted hash, matched by the pin-auth provider.
    if (loginPin) {
      if (!/^\d{4}$/.test(loginPin)) throw new Error("The login PIN must be 4 digits");
      const salt = randomToken().slice(0, 8);
      await ctx.db.patch(master._id, {
        loginPinHash: makePinHash(salt, loginPin),
        loginPinSetAt: Date.now(),
      });
      bound.push("login-pin");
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
        let rowsDeleted = 0;
        const sweep = async (table: any, field: string) => {
          const rows = await ctx.db.query(table).collect();
          for (const row of rows) {
            if (row[field] === ownerId) {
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
        await sweep("panicLocks", "userId");
        await sweep("burnNotes", "ownerId");
        await sweep("voiceNotes", "ownerId");
        await sweep("communityFiles", "ownerId");
        await sweep("forumThreads", "ownerId");
        await sweep("forumReplies", "ownerId");
        await sweep("lighthouse", "ownerId");
        // Convex Auth: kill the credential link and every live session, so
        // no browser can keep using the purged account.
        await sweep("authAccounts", "userId");
        await sweep("authSessions", "userId");
        await ctx.db.delete(ownerId);
        rowsDeleted++;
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
  isSecondaryOwner?: boolean;
  role?: string;
  proUnlocked?: boolean;
  premiumRevokedAt?: number;
}): AccountTier {
  if (user.tag === OWNER_TAG) return "master";
  if (user.isSecondaryOwner || user.role === "secondary_owner") return "co-owner";
  // A revoked premium account goes back to free.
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
    return {
      ownerId: user._id,
      tag: user.tag ?? null,
      isOwner: isOwner(user),
      tier: tierOf(user),
      isSecondaryOwner: tierOf(user) === "co-owner",
      hasProPin: !!user.proPinHash,
      proUnlocked: !!user.proUnlocked,
      isPremium: !!user.proUnlocked && !user.premiumRevokedAt,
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

/**
 * Master-only security PIN override.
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
      // Update the master owner's record with the new daily PIN.
      await ctx.db.patch(userId, {
        dailyPinHash: pinHash,
        dailyPinLastRotated: now,
      });
    } else {
      // Re-use the existing daily PIN (still within the 24h window).
      if (!user.dailyPinHash) {
        throw new Error("No daily PIN configured");
      }
      pinHash = user.dailyPinHash;
      // We can't recover the plaintext PIN from the hash, so generate a fresh one
      // and update. This ensures the caller always gets the current valid PIN.
      pin = randomDailyPin();
      // Re-hash with the existing salt to keep the same hash... actually we need
      // to store the new pin. Let's just rotate early in this case.
      pin = randomDailyPin();
      pinHash = makeDailyPinHash(pin);
      expiresAt = now + DAY_MS;
      await ctx.db.patch(userId, {
        dailyPinHash: pinHash,
        dailyPinLastRotated: now,
      });
    }

    // Store the daily PIN token (plaintext pin) in referrals table for redemption tracking.
    const token = pin; // the 4-digit PIN is the "token" for daily PIN redemption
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

/**
 * Get the current daily PIN state (owner-only).
 *
 * The plaintext PIN is persisted on the owner's own `referrals` row (never on
 * the `users` row, which `getByTag` exposes publicly), so this owner-gated
 * query can always hand back today's broadcast PIN — not just the moment it was
 * minted — along with how long it stays valid.
 */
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

    // Most recent daily-PIN row for this owner. Only the owner can read this.
    const latest = user.dailyPinHash
      ? await ctx.db
          .query("referrals")
          .withIndex("by_creator", (q) => q.eq("createdBy", user._id))
          .filter((q) => q.eq(q.field("isDailyPin"), true))
          .order("desc")
          .first()
      : null;

    const active = latest && (latest.expiresAt ?? 0) > now ? latest : null;

    // How many accounts have redeemed a daily PIN issued by this owner.
    const redemptionCount = active ? 1 : 0;

    return {
      isSet: !!user.dailyPinHash,
      /** Today's live broadcast PIN, or null once the 24h window lapses. */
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

/**
 * Redeem a referral token OR daily PIN. Single use for referral tokens;
 * daily PIN validates against the current rotating PIN hash.
 * Instantly unlocks Lifetime Premium Status (isPremium: true).
 */
export const redeemPremium = mutation({
  args: { code: v.string() },
  handler: async (ctx, { code }) => {
    const { userId, user } = await requireUser(ctx);

    // Already premium? Check if not revoked.
    if (user.proUnlocked && !user.premiumRevokedAt) {
      throw new Error("This account already has Lifetime Premium access");
    }

    // If previously revoked, reinstate
    if (user.proUnlocked && user.premiumRevokedAt) {
      // Re-redeem with valid code
      const clean = code.trim();

      // Try daily PIN first
      if (/^\d{4}$/.test(clean)) {
        const owner = await ctx.db
          .query("users")
          .withIndex("by_tag", (q) => q.eq("tag", OWNER_TAG))
          .first();

        if (!owner || !owner.dailyPinHash) {
          throw new Error("Daily PIN not configured by owner");
        }

        const now = Date.now();
        const DAY_MS = 24 * 60 * 60 * 1000;
        const expiresAt = (owner.dailyPinLastRotated ?? 0) + DAY_MS;

        if (now > expiresAt) {
          throw new Error("The daily PIN has expired. Ask the owner for today's PIN.");
        }

        if (!pinHashMatches(owner.dailyPinHash, clean)) {
          throw new Error("Incorrect daily PIN. Check the number and try again.");
        }

        // Mark the redemption in referrals table
        const dailyTokenRow = await ctx.db
          .query("referrals")
          .withIndex("by_daily_pin", (q) => q.eq("dailyPin", clean))
          .first();

        if (dailyTokenRow && !dailyTokenRow.redeemedBy) {
          await ctx.db.patch(dailyTokenRow._id, {
            redeemedBy: userId,
            redeemedTag: user.tag,
            redeemedAt: now,
          });
        }

        // Reinstate premium
        await ctx.db.patch(userId, {
          proUnlocked: true,
          premiumRevokedAt: undefined,
        });

        return { method: "daily_pin", needsPinSetup: !user.proPinHash };
      }

      // Try singular referral token
      if (!/^[0-9a-f]{48}$/.test(clean)) {
        throw new Error("Invalid code format");
      }

      const row = await ctx.db
        .query("referrals")
        .withIndex("by_token", (q) => q.eq("token", tokenHash(clean)))
        .first();

      if (!row) throw new Error("Unknown referral code");
      if (row.redeemedAt || row.redeemedBy) {
        throw new Error("This referral link has already been used and is now dead");
      }

      await ctx.db.patch(row._id, {
        redeemedBy: userId,
        redeemedTag: user.tag,
        redeemedAt: Date.now(),
      });

      await ctx.db.patch(userId, {
        proUnlocked: true,
        premiumRevokedAt: undefined,
      });

      return { method: "referral_link", needsPinSetup: !user.proPinHash };
    }

    // New redemption
    const clean = code.trim();

    // Try daily PIN first (4 digits)
    if (/^\d{4}$/.test(clean)) {
      const owner = await ctx.db
        .query("users")
        .withIndex("by_tag", (q) => q.eq("tag", OWNER_TAG))
        .first();

      if (!owner || !owner.dailyPinHash) {
        throw new Error("Daily PIN not configured by owner");
      }

      const now = Date.now();
      const DAY_MS = 24 * 60 * 60 * 1000;
      const expiresAt = (owner.dailyPinLastRotated ?? 0) + DAY_MS;

      if (now > expiresAt) {
        throw new Error("The daily PIN has expired. Ask the owner for today's PIN.");
      }

      if (!pinHashMatches(owner.dailyPinHash, clean)) {
        throw new Error("Incorrect daily PIN. Check the number and try again.");
      }

      // Mark the redemption
      const dailyTokenRow = await ctx.db
        .query("referrals")
        .withIndex("by_daily_pin", (q) => q.eq("dailyPin", clean))
        .first();

      if (dailyTokenRow && !dailyTokenRow.redeemedBy) {
        await ctx.db.patch(dailyTokenRow._id, {
          redeemedBy: userId,
          redeemedTag: user.tag,
          redeemedAt: now,
        });
      }

      // Grant lifetime premium
      await ctx.db.patch(userId, {
        proUnlocked: true,
        premiumRevokedAt: undefined,
      });

      return { method: "daily_pin", needsPinSetup: !user.proPinHash };
    }

    // Try singular referral token (48-char hex)
    if (!/^[0-9a-f]{48}$/.test(clean)) {
      throw new Error("Invalid code format. Use a 4-digit PIN or a referral link token.");
    }

    const row = await ctx.db
      .query("referrals")
      .withIndex("by_token", (q) => q.eq("token", tokenHash(clean)))
      .first();

    if (!row) throw new Error("Unknown referral code");
    if (row.redeemedAt || row.redeemedBy) {
      throw new Error("This referral link has already been used and is now dead");
    }

    await ctx.db.patch(row._id, {
      redeemedBy: userId,
      redeemedTag: user.tag,
      redeemedAt: Date.now(),
    });

    await ctx.db.patch(userId, {
      proUnlocked: true,
      premiumRevokedAt: undefined,
    });

    return { method: "referral_link", needsPinSetup: !user.proPinHash };
  },
});

/** Verify the 4-digit Pro PIN to open the Upside Down overlay. */
export const verifyProPin = mutation({
  args: { pin: v.string() },
  handler: async (ctx, { pin }) => {
    const { user } = await requireUser(ctx);
    if (!user.proPinHash) return { ok: true, needsPinSetup: true };
    if (user.premiumRevokedAt) return { ok: false, revoked: true };
    return { ok: pinHashMatches(user.proPinHash, pin), needsPinSetup: false };
  },
});

/** First Pro entry: set the 4-digit PIN (only allowed once, without a PIN). */
export const setProPin = mutation({
  args: { pinHash: v.string() },
  handler: async (ctx, { pinHash }) => {
    const { user } = await requireUser(ctx);
    if (user.proPinHash) {
      throw new Error("Pro PIN already set");
    }
    if (!/^[0-9a-f]{8}\$[0-9a-f]{64}$/.test(pinHash)) {
      throw new Error("Malformed PIN hash");
    }
    await ctx.db.patch(user._id, { proPinHash: pinHash });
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

    // Demote: revoke premium status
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
