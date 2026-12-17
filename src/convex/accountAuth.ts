import { getAuthUserId } from "@convex-dev/auth/server";
import { ConvexError, v } from "convex/values";
import { internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import type { DatabaseReader, MutationCtx } from "./_generated/server";
import {
  action,
  internalAction,
  internalMutation,
  internalQuery,
  mutation,
  query,
} from "./_generated/server";
import { isGuestUser, isOwnerEmail, isOwnerTag, isQuarantined } from "./util";

/**
 * A_ccount — one master login for every app the owner ships.
 *
 * The Archive is the only place an A_ccount can be *created*. Other apps
 * (Vecna) only offer "Sign in with your A_ccount"; if the person has none they
 * are pointed back here.
 *
 * What lives where:
 *   • `accounts`          — one row per person: email, bcrypt PIN hash, lockout.
 *   • `accountIdentities` — how the person proved that email (Google, GitHub,
 *                           emailed code, PIN) plus the per-app account links.
 *   • `accountSessions`   — bearer tokens handed to another app after an
 *                           email + PIN sign-in. Only the SHA-256 digest is
 *                           stored.
 *   • `users`             — the Archive's own account. It is linked, never
 *                           recreated, so coins, tiers, tags, chats, memories
 *                           and Discord bridge links all stay exactly as they
 *                           were.
 *
 * The PIN itself is bcrypt-hashed in `accountHash.ts` and never stored, logged
 * or returned in plaintext. PIN and OTP attempts are rate limited here.
 */

/** The only PIN shape: exactly six digits. */
export const ACCOUNT_PIN_RE = /^\d{6}$/;

/** Wrong PINs allowed before a temporary lock. */
const MAX_PIN_ATTEMPTS = 5;

/** How long a locked A_ccount stays locked, in ms. */
const PIN_LOCK_MS = 15 * 60 * 1000;

/** Lifetime of a token handed to another app (Vecna). */
const APP_SESSION_TTL_MS = 90 * 24 * 60 * 60 * 1000;

/** Canonical A_ccount email: trimmed, lowercase, one spelling only. */
export function normalizeAccountEmail(raw: unknown): string {
  return String(raw ?? "").trim().toLowerCase();
}

function pinProblem(pin: string): string | null {
  if (!ACCOUNT_PIN_RE.test(pin)) {
    return "Your PIN is exactly six digits.";
  }
  return null;
}

async function readAccountByEmail(
  ctx: { db: DatabaseReader },
  email: string,
) {
  if (!email.includes("@")) return null;
  return await ctx.db
    .query("accounts")
    .withIndex("by_email", (q) => q.eq("email", email))
    .first();
}

/** Link an identity row once. Repeating the same proof is a no-op. */
async function addIdentity(
  ctx: MutationCtx,
  accountId: Id<"accounts">,
  provider: "google" | "github" | "email" | "pin" | "archive" | "vecna",
  subject: string,
  email?: string,
) {
  const existing = await ctx.db
    .query("accountIdentities")
    .withIndex("by_provider_subject", (q) =>
      q.eq("provider", provider).eq("subject", subject),
    )
    .first();
  if (existing) {
    if (existing.accountId !== accountId) {
      await ctx.db.patch(existing._id, { accountId, email, linkedAt: Date.now() });
    }
    return existing._id;
  }
  return await ctx.db.insert("accountIdentities", {
    accountId,
    provider,
    subject,
    email,
    linkedAt: Date.now(),
  });
}

/**
 * Find or create the A_ccount for an email. Used by every creation path:
 * Google, GitHub, email + password and the emailed code all land here once
 * Convex Auth has a session, and the A_ccount is keyed by the verified email.
 */
export const ensureMine = mutation({
  args: {
    email: v.optional(v.string()),
    provider: v.optional(v.union(v.literal("google"), v.literal("github"), v.literal("email"))),
  },
  handler: async (ctx, { email: typedEmail, provider }) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) throw new ConvexError("Sign in first.");
    const user = await ctx.db.get(userId);
    if (!user) throw new ConvexError("Sign in first.");
    if (isGuestUser(user)) {
      throw new ConvexError(
        "Guest sessions are throwaway. Create an A_ccount to keep a login.",
      );
    }
    const email = normalizeAccountEmail(typedEmail ?? user.email);
    if (!email.includes("@")) {
      throw new ConvexError("Add an email address to your A_ccount.");
    }

    let account = await readAccountByEmail(ctx, email);
    if (!account) {
      const now = Date.now();
      const accountId = await ctx.db.insert("accounts", {
        email,
        createdAt: now,
        archiveUserId: userId,
      });
      await addIdentity(ctx, accountId, "email", email, email);
      account = (await ctx.db.get(accountId))!;
    } else if (account.archiveUserId && account.archiveUserId !== userId) {
      // The A_ccount already points at a different Archive account. Refuse
      // rather than quietly stealing the link: nothing is destroyed either way.
      throw new ConvexError(
        "That email already has an A_ccount with a different Archive account.",
      );
    } else if (!account.archiveUserId) {
      await ctx.db.patch(account._id, { archiveUserId: userId });
    }

    await addIdentity(ctx, account._id, "archive", String(userId), email);
    if (provider) await addIdentity(ctx, account._id, provider, email, email);
    await addIdentity(ctx, account._id, "pin", email, email);
    if (!user.email) await ctx.db.patch(userId, { email });

    return { email: account.email, pinSet: !!account.pinHash };
  },
});

/**
 * The gate's source of truth.
 *
 * `needsPin` is true for a signed-in non-guest whose A_ccount has no PIN yet —
 * that is the one-time "Create your PIN" screen, for new and existing accounts
 * alike. Guests and signed-out visitors never see it.
 */
export const myAccount = query({
  args: {},
  handler: async (ctx) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) {
      return {
        signedIn: false,
        isGuest: true,
        needsPin: false,
        hasAccount: false,
        pinSet: false,
        email: null as string | null,
      };
    }
    const user = await ctx.db.get(userId);
    if (!user) {
      return {
        signedIn: false,
        isGuest: true,
        needsPin: false,
        hasAccount: false,
        pinSet: false,
        email: null as string | null,
      };
    }
    const guest = isGuestUser(user);
    const email = normalizeAccountEmail(user.email);
    if (guest) {
      return {
        signedIn: true,
        isGuest: true,
        needsPin: false,
        hasAccount: false,
        pinSet: false,
        email: email || null,
      };
    }
    const account = email ? await readAccountByEmail(ctx, email) : null;
    return {
      signedIn: true,
      isGuest: false,
      needsPin: !account?.pinHash,
      hasAccount: !!account,
      pinSet: !!account?.pinHash,
      email: account?.email ?? (email || null),
    };
  },
});

/** Does this email have an A_ccount, and is its PIN set? */
export const status = query({
  args: { email: v.string() },
  handler: async (ctx, { email }) => {
    const normalized = normalizeAccountEmail(email);
    if (!normalized.includes("@")) return { exists: false, hasPin: false };
    const account = await readAccountByEmail(ctx, normalized);
    return { exists: !!account, hasPin: !!account?.pinHash };
  },
});

/** The signed-in account's A_ccount row, or null. Internal. */
export const readMine = internalQuery({
  args: {},
  handler: async (ctx) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) return null;
    const user = await ctx.db.get(userId);
    if (!user || isGuestUser(user)) return null;
    const email = normalizeAccountEmail(user.email);
    return email ? await readAccountByEmail(ctx, email) : null;
  },
});

export const readAccountByEmailInternal = internalQuery({
  args: { email: v.string() },
  handler: async (ctx, { email }) => readAccountByEmail(ctx, email),
});

/** Write a fresh bcrypt hash for the signed-in A_ccount. */
export const storePinForCurrentUser = internalMutation({
  args: { hash: v.string(), email: v.optional(v.string()) },
  handler: async (ctx, { hash, email: typedEmail }) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) throw new ConvexError("Sign in first.");
    const user = await ctx.db.get(userId);
    if (!user) throw new ConvexError("Sign in first.");
    if (isGuestUser(user)) {
      throw new ConvexError(
        "Guest sessions are throwaway. Create an A_ccount to keep a PIN.",
      );
    }
    const email = normalizeAccountEmail(typedEmail ?? user.email);
    if (!email.includes("@")) {
      throw new ConvexError("Add an email address to your A_ccount.");
    }
    let account = await readAccountByEmail(ctx, email);
    if (!account) {
      const accountId = await ctx.db.insert("accounts", {
        email,
        createdAt: Date.now(),
        archiveUserId: userId,
      });
      account = (await ctx.db.get(accountId))!;
      await addIdentity(ctx, accountId, "email", email, email);
      await addIdentity(ctx, accountId, "archive", String(userId), email);
      await addIdentity(ctx, accountId, "pin", email, email);
    }
    if (!account.archiveUserId) {
      await ctx.db.patch(account._id, { archiveUserId: userId });
      await addIdentity(ctx, account._id, "archive", String(userId), email);
    }
    if (!user.email) await ctx.db.patch(userId, { email });

    const now = Date.now();
    await ctx.db.patch(account._id, {
      pinHash: hash,
      pinSetAt: now,
      pinFailedAttempts: 0,
      pinLockedUntil: undefined,
      lastSignInAt: account.lastSignInAt ?? now,
    });
    return { ok: true as const, email: account.email, setAt: now };
  },
});

/** Write a fresh bcrypt hash for an A_ccount found by email (PIN reset). */
export const storePinForEmail = internalMutation({
  args: { email: v.string(), hash: v.string() },
  handler: async (ctx, { email, hash }) => {
    const account = await readAccountByEmail(ctx, normalizeAccountEmail(email));
    if (!account) {
      throw new ConvexError(
        "This email has no A_ccount. Create one in The Archive first.",
      );
    }
    const now = Date.now();
    await ctx.db.patch(account._id, {
      pinHash: hash,
      pinSetAt: now,
      pinFailedAttempts: 0,
      pinLockedUntil: undefined,
    });
    return { ok: true as const, setAt: now };
  },
});

/** Count one wrong PIN. Locks the A_ccount after five. */
export const notePinFailure = internalMutation({
  args: { accountId: v.id("accounts") },
  handler: async (ctx, { accountId }) => {
    const account = await ctx.db.get(accountId);
    if (!account) return { locked: false, remaining: 0 };
    const attempts = (account.pinFailedAttempts ?? 0) + 1;
    if (attempts >= MAX_PIN_ATTEMPTS) {
      await ctx.db.patch(accountId, {
        pinFailedAttempts: 0,
        pinLockedUntil: Date.now() + PIN_LOCK_MS,
      });
      return { locked: true, remaining: 0 };
    }
    await ctx.db.patch(accountId, { pinFailedAttempts: attempts });
    return { locked: false, remaining: MAX_PIN_ATTEMPTS - attempts };
  },
});

export const clearPinFailures = internalMutation({
  args: { accountId: v.id("accounts"), signedIn: v.optional(v.boolean()) },
  handler: async (ctx, { accountId, signedIn }) => {
    await ctx.db.patch(accountId, {
      pinFailedAttempts: 0,
      pinLockedUntil: undefined,
      ...(signedIn ? { lastSignInAt: Date.now() } : {}),
    });
    return { ok: true as const };
  },
});

/**
 * Resolve the Archive account behind an A_ccount, creating it only when the
 * email has never been in The Archive. An existing row is linked, never
 * rebuilt, so every coin, tier, tag, chat, memory and bridge link survives.
 */
export const resolveArchiveUser = internalMutation({
  args: { accountId: v.id("accounts") },
  handler: async (ctx, { accountId }): Promise<{ userId: Id<"users"> }> => {
    const account = await ctx.db.get(accountId);
    if (!account) throw new ConvexError("That A_ccount no longer exists.");
    if (account.disabled) {
      throw new ConvexError("This A_ccount is disabled.");
    }

    let userId: Id<"users">;
    const linked = account.archiveUserId
      ? await ctx.db.get(account.archiveUserId)
      : null;
    if (linked) {
      userId = linked._id;
    } else {
      const existing = await ctx.db
        .query("users")
        .withIndex("email", (q) => q.eq("email", account.email))
        .first();
      if (existing) {
        if (isQuarantined(existing)) {
          throw new ConvexError("This account is not available.");
        }
        userId = existing._id;
        await ctx.db.patch(account._id, { archiveUserId: userId });
        await addIdentity(ctx, account._id, "archive", String(userId), account.email);
      } else {
        userId = await ctx.db.insert("users", {
          email: account.email,
          name: account.email.split("@")[0],
          isAnonymous: false,
        });
        await ctx.db.patch(account._id, { archiveUserId: userId });
        await addIdentity(ctx, account._id, "archive", String(userId), account.email);
      }
    }

    // A master address always opens Master Controls, even when its first
    // sign-in came from the Vecna app instead of the website.
    if (isOwnerEmail(account.email)) {
      await ctx.runMutation(internal.referrals.promoteOwnerById, { userId });
    }
    return { userId };
  },
});

/** Tag, role and name for an Archive user row (internal). */
export const archiveUserInternal = internalQuery({
  args: { userId: v.id("users") },
  handler: async (ctx, { userId }) => {
    const user = await ctx.db.get(userId);
    if (!user) return null;
    return {
      tag: user.tag ?? "",
      role: user.role ?? "free",
      name: user.name ?? "",
    };
  },
});

/** Make sure `authAccounts` knows this A_ccount, so Convex Auth links the row. */
export const linkAuthAccount = internalMutation({
  args: { userId: v.id("users"), email: v.string() },
  handler: async (ctx, { userId, email }) => {
    const existing = await ctx.db
      .query("authAccounts")
      .withIndex("providerAndAccountId", (q) =>
        q.eq("provider", "account-pin").eq("providerAccountId", email),
      )
      .unique();
    if (existing) {
      if (existing.userId !== userId) {
        await ctx.db.patch(existing._id, { userId });
      }
      return { ok: true as const };
    }
    await ctx.db.insert("authAccounts", {
      userId,
      provider: "account-pin",
      providerAccountId: email,
    });
    return { ok: true as const };
  },
});

/**
 * Validate an email + 6-digit PIN and return the Archive account it opens.
 *
 * Node-only because bcrypt is a Node library: this action asks
 * `accountHash.comparePin` and writes through internal mutations. A wrong PIN
 * counts towards the lockout; a locked A_ccount refuses before hashing.
 */
export const verifyPinForSignIn = internalAction({
  args: { email: v.string(), pin: v.string() },
  handler: async (ctx, { email, pin }): Promise<{ userId: Id<"users"> }> => {
    const normalized = normalizeAccountEmail(email);
    if (!normalized.includes("@")) {
      throw new ConvexError("Enter a valid email address.");
    }
    const problem = pinProblem(pin);
    if (problem) throw new ConvexError(problem);

    const account = await ctx.runQuery(
      internal.accountAuth.readAccountByEmailInternal,
      { email: normalized },
    );
    if (!account || account.disabled) {
      throw new ConvexError(
        "This email has no A_ccount. Create one in The Archive first.",
      );
    }
    if (account.pinLockedUntil && account.pinLockedUntil > Date.now()) {
      throw new ConvexError(
        "Too many wrong PINs. Try again in 15 minutes, or reset your PIN by email.",
      );
    }
    if (!account.pinHash) {
      throw new ConvexError(
        "This A_ccount has no PIN yet. Sign in with Google, GitHub or an emailed code, then set one.",
      );
    }

    const { ok } = await ctx.runAction(internal.accountHash.comparePin, {
      pin,
      hash: account.pinHash,
    });
    if (!ok) {
      const failure = await ctx.runMutation(
        internal.accountAuth.notePinFailure,
        { accountId: account._id },
      );
      throw new ConvexError(
        failure.locked
          ? "Too many wrong PINs. Try again in 15 minutes, or reset your PIN by email."
          : "That email or PIN is not correct.",
      );
    }

    await ctx.runMutation(internal.accountAuth.clearPinFailures, {
      accountId: account._id,
      signedIn: true,
    });
    const { userId } = await ctx.runMutation(
      internal.accountAuth.resolveArchiveUser,
      { accountId: account._id },
    );
    await ctx.runMutation(internal.accountAuth.linkAuthAccount, {
      userId,
      email: normalized,
    });
    return { userId };
  },
});

/**
 * Set (or replace) the signed-in account's A_ccount PIN.
 *
 * The browser sends the six digits once; they are hashed here with bcrypt and
 * only the hash is written. No plaintext PIN reaches the database.
 */
export const setPin = action({
  args: { pin: v.string(), email: v.optional(v.string()) },
  handler: async (ctx, { pin, email }): Promise<{ ok: true; email: string }> => {
    const problem = pinProblem(pin);
    if (problem) throw new ConvexError(problem);
    const { hash } = await ctx.runAction(internal.accountHash.hashPin, { pin });
    const stored = await ctx.runMutation(
      internal.accountAuth.storePinForCurrentUser,
      { hash, email },
    );
    return { ok: true, email: stored.email };
  },
});

/** Replace the PIN for the signed-in A_ccount after proving the current one. */
export const changePin = action({
  args: { currentPin: v.string(), pin: v.string() },
  handler: async (ctx, { currentPin, pin }): Promise<{ ok: true }> => {
    const problem = pinProblem(pin);
    if (problem) throw new ConvexError(problem);
    const account = await ctx.runQuery(internal.accountAuth.readMine, {});
    if (!account?.pinHash) {
      throw new ConvexError("This A_ccount has no PIN yet. Set one first.");
    }
    const { ok } = await ctx.runAction(internal.accountHash.comparePin, {
      pin: currentPin,
      hash: account.pinHash,
    });
    if (!ok) throw new ConvexError("That current PIN is not correct.");
    const { hash } = await ctx.runAction(internal.accountHash.hashPin, { pin });
    await ctx.runMutation(internal.accountAuth.storePinForEmail, {
      email: account.email,
      hash,
    });
    return { ok: true };
  },
});

/**
 * Reset a forgotten PIN with a code emailed to the A_ccount address.
 *
 * The code is the Archive's existing six-digit OTP (issued and mailed by
 * `emailOtpSend.requestEmailOtp`, verified server-side by `emailOtpAuth`), so
 * there is exactly one OTP implementation and one set of limits. A valid code
 * lets the person choose a new PIN; it never returns the old one.
 */
export const resetPin = action({
  args: {
    email: v.string(),
    challengeId: v.string(),
    code: v.string(),
    pin: v.string(),
  },
  handler: async (ctx, { email, challengeId, code, pin }): Promise<{ ok: true }> => {
    const problem = pinProblem(pin);
    if (problem) throw new ConvexError(problem);
    const normalized = normalizeAccountEmail(email);
    const account = await ctx.runQuery(
      internal.accountAuth.readAccountByEmailInternal,
      { email: normalized },
    );
    if (!account) {
      throw new ConvexError(
        "This email has no A_ccount. Create one in The Archive first.",
      );
    }
    // Throws when the code is wrong, expired or already used.
    await ctx.runMutation(internal.emailOtpAuth.verifyAndResolveUser, {
      email: normalized,
      challengeId,
      code: String(code ?? "").trim(),
    });
    const { hash } = await ctx.runAction(internal.accountHash.hashPin, { pin });
    await ctx.runMutation(internal.accountAuth.storePinForEmail, {
      email: normalized,
      hash,
    });
    return { ok: true };
  },
});

/** Issue a bearer token for another app after an A_ccount sign-in. */
export const issueAppSession = internalMutation({
  args: { accountId: v.id("accounts"), app: v.string() },
  handler: async (ctx, { accountId, app }) => {
    const token = `ac_${crypto.randomUUID().replace(/-/g, "")}${crypto.randomUUID().replace(/-/g, "")}`;
    const tokenHash = await sha256Hex(token);
    const now = Date.now();
    const expiresAt = now + APP_SESSION_TTL_MS;
    await ctx.db.insert("accountSessions", {
      accountId,
      tokenHash,
      app,
      createdAt: now,
      expiresAt,
    });
    if (app === "vecna") {
      const account = await ctx.db.get(accountId);
      if (account) {
        await addIdentity(ctx, accountId, "vecna", String(accountId), account.email);
      }
    }
    return { token, expiresAt };
  },
});

/** Check a bearer token and return the A_ccount behind it. */
export const verifyAppSession = internalMutation({
  args: { token: v.string(), app: v.string() },
  handler: async (ctx, { token, app }) => {
    if (!token.startsWith("ac_")) return null;
    const tokenHash = await sha256Hex(token);
    const row = await ctx.db
      .query("accountSessions")
      .withIndex("by_hash", (q) => q.eq("tokenHash", tokenHash))
      .first();
    if (!row || row.app !== app) return null;
    if (row.revokedAt || row.expiresAt <= Date.now()) return null;
    const account = await ctx.db.get(row.accountId);
    if (!account || account.disabled) return null;
    await ctx.db.patch(row._id, { lastUsedAt: Date.now() });
    const linked = account.archiveUserId
      ? await ctx.db.get(account.archiveUserId)
      : null;
    const user =
      linked ??
      (await ctx.db
        .query("users")
        .withIndex("email", (q) => q.eq("email", account.email))
        .first());
    return {
      accountId: account._id,
      email: account.email,
      expiresAt: row.expiresAt,
      pinSet: !!account.pinHash,
      archiveUserId: user?._id ?? null,
      tag: user?.tag ?? "",
      role: user && isOwnerTag(user.tag) ? ("dungeon_master" as const) : ("master" as const),
    };
  },
});

/** Retire a bearer token. */
export const revokeAppSession = internalMutation({
  args: { token: v.string() },
  handler: async (ctx, { token }) => {
    const tokenHash = await sha256Hex(token);
    const row = await ctx.db
      .query("accountSessions")
      .withIndex("by_hash", (q) => q.eq("tokenHash", tokenHash))
      .first();
    if (!row || row.revokedAt) return { revoked: false };
    const revokedAt = Date.now();
    await ctx.db.patch(row._id, { revokedAt });
    // A Vecna sign-in token also owns a link row; retire it with the session so
    // the phone stops working everywhere at once.
    const link = await ctx.db
      .query("vecnaLinks")
      .withIndex("by_hash", (q) => q.eq("tokenHash", tokenHash))
      .first();
    if (link && !link.revokedAt) {
      await ctx.db.patch(link._id, { revokedAt, revokedByTag: "A_ccount sign-out" });
    }
    return { revoked: true };
  },
});

/**
 * Security System — owner-only, read-only A_ccount counts for Settings.
 *
 * Returns `null` for anyone who is not the Dungeon Master; the client hides
 * the panel for those accounts as well.
 */
export const accountSecurityStats = query({
  args: {},
  handler: async (ctx) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) return null;
    const user = await ctx.db.get(userId);
    if (!user) return null;
    if (!isOwnerTag(user.tag) && !isOwnerEmail(user.email)) return null;

    const now = Date.now();
    const weekAgo = now - 7 * 24 * 60 * 60 * 1000;
    const monthAgo = now - 30 * 24 * 60 * 60 * 1000;

    const accounts = await ctx.db.query("accounts").collect();
    const identities = await ctx.db.query("accountIdentities").collect();
    const sessions = await ctx.db.query("accountSessions").collect();

    const vecnaLinked = new Set<string>();
    for (const identity of identities) {
      if (identity.provider === "vecna") vecnaLinked.add(String(identity.accountId));
    }
    for (const session of sessions) {
      if (session.app === "vecna") vecnaLinked.add(String(session.accountId));
    }

    let active7 = 0;
    let active30 = 0;
    let inactive = 0;
    let disabled = 0;
    let linkedArchive = 0;
    let linkedVecna = 0;
    const signIns: { email: string; at: number }[] = [];

    for (const account of accounts) {
      const last = account.lastSignInAt;
      if (last !== undefined && last >= weekAgo) active7 += 1;
      if (last !== undefined && last >= monthAgo) active30 += 1;
      if (last === undefined || last < monthAgo) inactive += 1;
      if (account.disabled) disabled += 1;
      if (account.archiveUserId) linkedArchive += 1;
      if (vecnaLinked.has(String(account._id))) linkedVecna += 1;
      if (last !== undefined) signIns.push({ email: account.email, at: last });
    }

    signIns.sort((a, b) => b.at - a.at);

    return {
      total: accounts.length,
      active7,
      active30,
      inactive,
      disabled,
      linkedArchive,
      linkedVecna,
      newestSignIns: signIns.slice(0, 5),
    };
  },
});

/** SHA-256 hex digest, for token storage and lookups. */
export async function sha256Hex(value: string): Promise<string> {
  const bytes = new TextEncoder().encode(value);
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest))
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
}
