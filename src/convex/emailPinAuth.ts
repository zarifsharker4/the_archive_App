import { ConvexCredentials } from "@convex-dev/auth/providers/ConvexCredentials";
import { ConvexError, v } from "convex/values";
import { internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { internalMutation, mutation, query } from "./_generated/server";
import {
  isQuarantined,
  makePinHash,
  pinHashMatches,
  pinLookup,
  requireUser,
} from "./util";

/**
 * EMAIL + PIN + SECRET WORD sign-in.
 *
 * A second, fully self-contained way into an account that does not involve
 * Google, GitHub or Firebase:
 *
 *   1. The visitor types their email address. `emailAccountStatus` reports
 *      whether that address already has an Archive account and whether its
 *      PIN and Secret Word are set up.
 *   2. They type their 4-digit PIN.
 *   3. They type their Secret Word — exactly one word, never a sentence.
 *
 * The provider below validates all three server-side and mints the session
 * itself, so nothing about the credential ever lives in client storage.
 *
 * Storage rules (mirroring `convex/loginPin.ts`):
 *   • `loginPinHash`  = `salt$sha256(salt + pin)` — the salted PIN.
 *   • `loginPinLookup`= unsalted digest of the PIN, indexed, so PIN matching is
 *     one index hit instead of a table scan.
 *   • `emailSecretHash` = `salt$sha256(salt + secretWord)`.
 * No plaintext PIN or Secret Word is ever persisted, and neither is ever
 * returned to a client.
 *
 * Deliberate security boundary: an existing account can only *set* these
 * credentials while it is already signed in (`setupCredentials`). Credential
 * creation is never allowed from an unauthenticated "enter any email" form —
 * that would let anyone who knows an address seize the account. Accounts that
 * predate this flow set their PIN and Secret Word after their next Google /
 * GitHub sign-in, and the app prompts them to do so.
 *
 * PASSWORDLESS E-MAIL OTP
 * -----------------------
 * The same provider also accepts a verified e-mail OTP, which is the Archive's
 * sixth way in ("Use E-mail OTP"). The credential shape is
 *
 *     signIn("email-pin", { email, challengeId, otpCode })
 *
 * where `challengeId`/`otpCode` come from `emailOtpSend.requestEmailOtp` and
 * `emailOtpAuth.verifyAndResolveUser`. The code was generated, hashed, expired
 * and single-used server-side; this branch only forwards it to that module and
 * returns the account it proves. No new auth provider is registered — the
 * provider list in `convex/auth.ts` is unchanged — and the PIN + Secret Word
 * path below is untouched, so both halves of "Sign in with Email" keep working.
 */

const PROVIDER = "email-pin";

/** A login PIN is exactly four digits, same as every other Archive keypad. */
const PIN_RE = /^\d{4}$/;

/**
 * A Secret Word is one word: 2–32 characters, no whitespace anywhere. A
 * sentence, a phrase or a space-separated string is rejected on purpose.
 */
const SECRET_WORD_RE = /^\S{2,32}$/;

/** Case- and whitespace-insensitive email, as stored everywhere else. */
export function normalizeEmail(raw: unknown): string {
  return String(raw ?? "").trim().toLowerCase();
}

/**
 * The Secret Word is compared case-insensitively and without surrounding
 * whitespace. It is one word, so no internal normalisation is needed.
 */
export function normalizeSecretWord(raw: unknown): string {
  return String(raw ?? "").trim().toLowerCase();
}

function normalizePin(raw: unknown): string {
  return String(raw ?? "").trim();
}

/** A fresh 8-hex-character salt for a salted credential hash. */
function newSalt(): string {
  return crypto.randomUUID().replace(/-/g, "").slice(0, 8);
}

/**
 * Is this email already an Archive account, and are its email credentials set?
 *
 * The sign-in screen calls this after the address is submitted so it can move
 * the visitor into the right next step instead of making them guess. It
 * exposes only what the next screen has to know — never a hash, never a tag.
 */
export const emailAccountStatus = query({
  args: { email: v.string() },
  handler: async (ctx, { email }) => {
    const normalized = normalizeEmail(email);
    if (!normalized.includes("@")) {
      return { exists: false, hasPin: false, hasSecretWord: false };
    }
    const user = await ctx.db
      .query("users")
      .withIndex("email", (q) => q.eq("email", normalized))
      .first();
    // A quarantined row is invisible everywhere, so it must not be a hint that
    // the address exists either.
    if (!user || isQuarantined(user)) {
      return { exists: false, hasPin: false, hasSecretWord: false };
    }
    return {
      exists: true,
      hasPin: !!user.loginPinHash,
      hasSecretWord: !!user.emailSecretHash,
    };
  },
});

/**
 * Create or rotate the signed-in account's PIN and Secret Word.
 *
 * Both are written together because they are two halves of one credential:
 * a PIN with no Secret Word (or the reverse) can never sign in.
 */
export const setupCredentials = mutation({
  args: {
    pin: v.string(),
    secretWord: v.string(),
  },
  handler: async (ctx, { pin, secretWord }) => {
    const { userId, user } = await requireUser(ctx);
    if (user.isAnonymous) {
      throw new ConvexError(
        "Guest sessions are throwaway — create an account to keep a PIN.",
      );
    }
    const cleanPin = normalizePin(pin);
    if (!PIN_RE.test(cleanPin)) {
      throw new ConvexError("A PIN must be exactly four digits.");
    }
    const cleanWord = normalizeSecretWord(secretWord);
    if (!SECRET_WORD_RE.test(cleanWord)) {
      throw new ConvexError(
        "A Secret Word is one word: 2–32 characters, no spaces.",
      );
    }
    const storedEmail = normalizeEmail(user.email);
    if (!storedEmail) {
      throw new ConvexError(
        "This account has no email on file. Add one first — email sign-in is matched through it.",
      );
    }

    // A fresh salt per write, so rotating the PIN invalidates the old hash
    // even if the same digits are chosen again.
    const salt = newSalt();
    const secretSalt = newSalt();
    const now = Date.now();
    await ctx.db.patch(userId, {
      loginPinHash: makePinHash(salt, cleanPin),
      loginPinLookup: pinLookup(cleanPin),
      loginPinSetAt: now,
      emailSecretHash: makePinHash(secretSalt, cleanWord),
      emailSecretSetAt: now,
    });
    return { ok: true, setAt: now, email: storedEmail };
  },
});

/**
 * Has this account set up email sign-in? Drives the in-app credentials card
 * and the one-time prompt for accounts that predate the flow.
 *
 * Never returns a PIN or a Secret Word — only whether each exists and when it
 * was last written. Both are change-only credentials: they can be replaced by
 * the signed-in owner and read back by nobody.
 */
export const credentialStatus = query({
  args: {},
  handler: async (ctx) => {
    const { user } = await requireUser(ctx);
    return {
      email: user.email ?? null,
      hasPin: !!user.loginPinHash,
      hasSecretWord: !!user.emailSecretHash,
      pinSetAt: user.loginPinSetAt ?? null,
      secretSetAt: user.emailSecretSetAt ?? null,
      // A guest has no permanent identity to attach a credential to.
      isGuest: !!user.isAnonymous || (user.tag ?? "").startsWith("@guest_"),
    };
  },
});

/** Result of one email + PIN + Secret Word attempt. */
type ResolvedAccount = {
  userId: Id<"users">;
  created: boolean;
};

/**
 * Internal: validate the triple and return the account it belongs to, creating
 * the account on first use.
 *
 * Kept internal because it converts credentials into an identity — exactly the
 * secret this whole flow trades on. Only `authorize` below may call it.
 */
export const resolveEmailCredentials = internalMutation({
  args: {
    email: v.string(),
    pin: v.string(),
    secretWord: v.string(),
  },
  handler: async (ctx, { email, pin, secretWord }): Promise<ResolvedAccount> => {
    const normalizedEmail = normalizeEmail(email);
    const cleanPin = normalizePin(pin);
    const cleanWord = normalizeSecretWord(secretWord);

    if (!normalizedEmail.includes("@")) {
      throw new ConvexError("Enter a valid email address.");
    }
    if (!PIN_RE.test(cleanPin)) {
      throw new ConvexError("A PIN must be exactly four digits.");
    }
    if (!SECRET_WORD_RE.test(cleanWord)) {
      throw new ConvexError("A Secret Word is one word: 2–32 characters.");
    }

    const existing = await ctx.db
      .query("users")
      .withIndex("email", (q) => q.eq("email", normalizedEmail))
      .first();

    const linkProvider = async (userId: Id<"users">) => {
      const account = await ctx.db
        .query("authAccounts")
        .withIndex("providerAndAccountId", (q) =>
          q.eq("provider", PROVIDER).eq("providerAccountId", normalizedEmail),
        )
        .unique();
      if (account) {
        if (account.userId !== userId) {
          await ctx.db.patch(account._id, { userId });
        }
        return;
      }
      await ctx.db.insert("authAccounts", {
        userId,
        provider: PROVIDER,
        providerAccountId: normalizedEmail,
      });
    };

    // ── New account: the first attempt creates it ────────────────────────
    if (!existing) {
      const now = Date.now();
      const userId = await ctx.db.insert("users", {
        email: normalizedEmail,
        // No inbox proof has happened yet: `emailVerificationTime` stays unset,
        // so this address can never be linked into an OAuth account by email
        // alone (the Firebase provider only links verified addresses).
        name: normalizedEmail.split("@")[0],
        loginPinHash: makePinHash(newSalt(), cleanPin),
        loginPinLookup: pinLookup(cleanPin),
        loginPinSetAt: now,
        emailSecretHash: makePinHash(newSalt(), cleanWord),
        emailSecretSetAt: now,
        registrationPending: false,
      });
      await linkProvider(userId);
      return { userId, created: true };
    }

    // ── Existing account: every factor must match ────────────────────────
    if (isQuarantined(existing)) {
      throw new ConvexError("This account is not available.");
    }
    if (!existing.loginPinHash) {
      throw new ConvexError(
        "This account has not set a PIN yet. Sign in once with Google or GitHub, then set your PIN and Secret Word in Settings.",
      );
    }
    if (!pinHashMatches(existing.loginPinHash, cleanPin)) {
      throw new ConvexError("That PIN is not correct.");
    }
    if (!existing.emailSecretHash) {
      throw new ConvexError(
        "This account has not set a Secret Word yet. Sign in once with Google or GitHub, then set it in Settings.",
      );
    }
    if (!pinHashMatches(existing.emailSecretHash, cleanWord)) {
      throw new ConvexError("That Secret Word is not correct.");
    }

    // Backfill the index digest for rows whose PIN predates it, so the next
    // attempt is an index hit. The hash above remains the real check.
    await ctx.db.patch(existing._id, { loginPinLookup: pinLookup(cleanPin) });
    await linkProvider(existing._id);
    return { userId: existing._id, created: false };
  },
});

/**
 * email-pin — the "Sign in with Email" provider.
 *
 * Registered in `convex/auth.ts` beside `firebase` and `master-handoff`. A
 * wrong PIN or Secret Word returns `null`, which Convex Auth reports as a
 * failed sign-in; the screen turns that into one sentence that never reveals
 * which factor was wrong. The Dungeon Master handoff is untouched and still
 * runs its own email → question → answer → PIN challenge.
 */
export const emailPinAuth = ConvexCredentials({
  id: PROVIDER,
  authorize: async (credentials, ctx): Promise<{ userId: Id<"users"> } | null> => {
    // ── Passwordless branch: a magic-link token ─────────────────────────
    // The token was mailed to a verified address and is single use. Consuming
    // it here — never in the browser — is what mints the session.
    const magicToken = String(credentials.magicToken ?? "").trim();
    if (magicToken) {
      if (magicToken.length < 16) return null;
      const consumed = (await ctx.runMutation(
        internal.magicLink.consumeMagicLink,
        { token: magicToken },
      )) as { userId: Id<"users"> | null } | null;
      return consumed?.userId ? { userId: consumed.userId } : null;
    }

    // ── Passwordless branch: a verified e-mail OTP ──────────────────────
    // Handled first because it carries no PIN and no Secret Word. A malformed
    // shape returns `null` (a plain failed sign-in) instead of throwing, so a
    // crafted request cannot distinguish "no such code" from "bad request".
    const otpCode = String(credentials.otpCode ?? "").trim();
    if (otpCode) {
      const otpEmail = normalizeEmail(credentials.email);
      const challengeId = String(credentials.challengeId ?? "").trim();
      if (
        !otpEmail.includes("@") ||
        !challengeId ||
        !/^\d{4,10}$/.test(otpCode)
      ) {
        return null;
      }
      const resolved = (await ctx.runMutation(
        internal.emailOtpAuth.verifyAndResolveUser,
        { email: otpEmail, challengeId, code: otpCode },
      )) as { userId: Id<"users"> } | null;
      return resolved?.userId ? { userId: resolved.userId } : null;
    }

    const email = normalizeEmail(credentials.email);
    const pin = normalizePin(credentials.pin);
    const secretWord = normalizeSecretWord(credentials.secretWord);

    // Shape mistakes are refused before any lookup so a malformed attempt can
    // never create an account with a half-written credential.
    if (!email.includes("@") || !PIN_RE.test(pin) || !SECRET_WORD_RE.test(secretWord)) {
      return null;
    }

    const result = (await ctx.runMutation(
      internal.emailPinAuth.resolveEmailCredentials,
      { email, pin, secretWord },
    )) as ResolvedAccount;

    if (!result?.userId) return null;
    return { userId: result.userId };
  },
});
