import { ConvexError, v } from "convex/values";
import type { Id } from "./_generated/dataModel";
import { internalMutation, query } from "./_generated/server";
import type { MutationCtx } from "./_generated/server";
import { isQuarantined, makePinHash, pinHashMatches } from "./util";

/**
 * E-mail OTP — the server half.
 *
 * A six-digit code proves the visitor can read the inbox before a session is
 * minted. Everything that decides whether a code is valid lives here, on the
 * server; the client only ever receives a challenge id and its expiry, and the
 * plaintext code exists just long enough for `emailOtpSend` to mail it.
 *
 * Rules this module keeps:
 *   • 6 numeric digits, cryptographically random.
 *   • Stored ONLY as `salt$sha256(salt + code)` — never in plaintext.
 *   • Valid for 10 minutes from issue, single use.
 *   • 45-second resend cooldown per address, so the endpoint cannot be turned
 *     into a mail bomb.
 *   • Five wrong attempts retire the challenge.
 *   • A verified code marks the account's e-mail as proven
 *     (`users.emailVerificationTime`) and resolves/creates the account for that
 *     address; the session itself is minted by the existing `email-pin`
 *     provider in `emailPinAuth.ts`, so no new auth provider is registered.
 *
 * Deliberate non-disclosure: requesting a code never reveals whether an address
 * already has an account.
 */

/** Digits in an OTP. Kept equal in `src/lib/email-otp.ts` and the UI. */
export const EMAIL_OTP_CODE_LENGTH = 6;

/** How long an issued code stays valid. */
export const EMAIL_OTP_EXPIRES_MINUTES = 10;

/** Minimum gap between two codes for one address. */
export const EMAIL_OTP_RESEND_COOLDOWN_SECONDS = 45;

/** Wrong guesses allowed before the challenge is retired. */
export const EMAIL_OTP_MAX_ATTEMPTS = 5;

const TTL_MS = EMAIL_OTP_EXPIRES_MINUTES * 60 * 1000;
const COOLDOWN_MS = EMAIL_OTP_RESEND_COOLDOWN_SECONDS * 1000;

/** The provider id that stores the account link (`authAccounts.provider`). */
const PROVIDER = "email-pin";

/** Shape check only — Apps Script is the deliverability authority. */
const EMAIL_RE = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;

/** Case- and whitespace-insensitive address, as stored everywhere else. */
export function normalizeOtpEmail(raw: unknown): string {
  return String(raw ?? "").trim().toLowerCase();
}

export function isEmailShaped(email: string): boolean {
  return EMAIL_RE.test(email);
}

/** A fresh 8-hex-character salt, matching every other Archive digest. */
function newSalt(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(4));
  return Array.from(bytes)
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
}

/**
 * A cryptographically random numeric code, zero-padded.
 *
 * `% 1_000_000` on a 32-bit uniform draw has a bias of roughly one part in
 * 4,000 against the lowest values — irrelevant for a 10-minute, 5-attempt,
 * single-use code, and the same construction `authTag.ts` already uses.
 */
export function newOtpCode(
  length: number = EMAIL_OTP_CODE_LENGTH,
): string {
  const digits = Math.max(4, Math.min(10, Math.round(length)));
  const limit = 10 ** digits;
  const bytes = crypto.getRandomValues(new Uint32Array(1));
  return String(bytes[0] % limit).padStart(digits, "0");
}

/** Constants the sign-in screen renders, so client and server cannot drift. */
export const emailOtpSettings = query({
  args: {},
  handler: () => ({
    codeLength: EMAIL_OTP_CODE_LENGTH,
    expiresMinutes: EMAIL_OTP_EXPIRES_MINUTES,
    resendCooldownSeconds: EMAIL_OTP_RESEND_COOLDOWN_SECONDS,
    maxAttempts: EMAIL_OTP_MAX_ATTEMPTS,
  }),
});

/**
 * Issue a challenge and hand the plaintext code back to the caller action only.
 *
 * Internal on purpose: the plaintext code must never cross the Convex client
 * boundary. Only `emailOtpSend.requestEmailOtp` may call this.
 */
export const startChallenge = internalMutation({
  args: {
    email: v.string(),
    mode: v.union(v.literal("signIn"), v.literal("signUp")),
  },
  handler: async (ctx, { email, mode }) => {
    const normalized = normalizeOtpEmail(email);
    if (!isEmailShaped(normalized)) {
      throw new ConvexError(
        "Enter a valid email address, like you@example.com.",
      );
    }

    const now = Date.now();
    // Newest first and bounded: only recent rows matter for the cooldown and
    // for retiring a still-live code, so a long-lived address cannot make this
    // read grow without limit.
    const previous = await ctx.db
      .query("emailOtpCodes")
      .withIndex("by_email", (q) => q.eq("email", normalized))
      .order("desc")
      .take(10);

    // Cooldown is measured from the most recent issue, consumed or not: a
    // burned code must not unlock an instant resend.
    const lastIssued = previous.reduce(
      (latest, row) => Math.max(latest, row.createdAt),
      0,
    );
    if (lastIssued && now - lastIssued < COOLDOWN_MS) {
      const secondsLeft = Math.ceil((COOLDOWN_MS - (now - lastIssued)) / 1000);
      throw new ConvexError(
        `Wait ${secondsLeft}s before requesting another code.`,
      );
    }

    // Any older pending code for this address is retired the moment a new one
    // is issued, so exactly one code can ever be live.
    for (const row of previous) {
      if (!row.consumedAt) {
        await ctx.db.patch(row._id, { consumedAt: now });
      }
    }

    const code = newOtpCode(EMAIL_OTP_CODE_LENGTH);
    const expiresAt = now + TTL_MS;
    const challengeId = await ctx.db.insert("emailOtpCodes", {
      email: normalized,
      mode,
      codeHash: makePinHash(newSalt(), code),
      expiresAt,
      attempts: 0,
      createdAt: now,
    });

    return {
      challengeId,
      code,
      email: normalized,
      expiresAt,
      resendCooldownSeconds: EMAIL_OTP_RESEND_COOLDOWN_SECONDS,
    };
  },
});

/**
 * Retire a challenge whose mail never left.
 *
 * Called by the sender when Apps Script refuses the request, so a failed send
 * leaves neither a usable code nor a cooldown that blocks the retry.
 */
export const discardChallenge = internalMutation({
  args: { challengeId: v.string() },
  handler: async (ctx, { challengeId }) => {
    const id = ctx.db.normalizeId("emailOtpCodes", challengeId);
    if (!id) return { discarded: false };
    const row = await ctx.db.get(id);
    if (!row) return { discarded: false };
    await ctx.db.patch(id, { consumedAt: row.consumedAt ?? Date.now() });
    return { discarded: true };
  },
});

/** Link the `email-pin` auth account for an address, idempotently. */
async function linkProviderAccount(
  ctx: MutationCtx,
  userId: Id<"users">,
  email: string,
): Promise<void> {
  const account = await ctx.db
    .query("authAccounts")
    .withIndex("providerAndAccountId", (q) =>
      q.eq("provider", PROVIDER).eq("providerAccountId", email),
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
    providerAccountId: email,
  });
}

/**
 * Check a code and resolve the account it proves.
 *
 * The returned `userId` is what `emailPinAuth.authorize` turns into a session.
 * A wrong, expired or spent code throws a readable `ConvexError`, which the
 * panel renders verbatim.
 */
export const verifyAndResolveUser = internalMutation({
  args: {
    email: v.string(),
    challengeId: v.string(),
    code: v.string(),
  },
  handler: async (ctx, { email, challengeId, code }) => {
    const normalized = normalizeOtpEmail(email);
    const typed = String(code ?? "").trim();
    if (!isEmailShaped(normalized)) {
      throw new ConvexError("Enter a valid email address and try again.");
    }
    if (!new RegExp(`^\\d{${EMAIL_OTP_CODE_LENGTH}}$`).test(typed)) {
      throw new ConvexError(
        `Enter the ${EMAIL_OTP_CODE_LENGTH}-digit code from the e-mail.`,
      );
    }

    const id = ctx.db.normalizeId("emailOtpCodes", challengeId);
    if (!id) {
      throw new ConvexError(
        "That code is no longer valid. Request a new one.",
      );
    }
    const row = await ctx.db.get(id);
    // A challenge that does not exist, or belongs to another address, is the
    // same answer: never confirm which addresses have pending codes.
    if (!row || row.email !== normalized) {
      throw new ConvexError(
        "That code is no longer valid. Request a new one.",
      );
    }
    if (row.consumedAt) {
      throw new ConvexError(
        "That code was already used. Request a new one.",
      );
    }

    const now = Date.now();
    if (row.expiresAt <= now) {
      await ctx.db.patch(row._id, { consumedAt: now });
      throw new ConvexError("That code has expired. Request a new one.");
    }
    if (row.attempts >= EMAIL_OTP_MAX_ATTEMPTS) {
      await ctx.db.patch(row._id, { consumedAt: now });
      throw new ConvexError(
        "Too many wrong attempts. Request a new code.",
      );
    }

    if (!pinHashMatches(row.codeHash, typed)) {
      const attempts = row.attempts + 1;
      const remaining = EMAIL_OTP_MAX_ATTEMPTS - attempts;
      const spent = remaining <= 0;
      await ctx.db.patch(row._id, {
        attempts,
        consumedAt: spent ? now : undefined,
      });
      throw new ConvexError(
        spent
          ? "Too many wrong attempts. Request a new code."
          : `That code is not correct. ${remaining} ${
              remaining === 1 ? "attempt" : "attempts"
            } left.`,
      );
    }

    // Single use: spent before any account work, so a retry cannot replay it.
    await ctx.db.patch(row._id, { consumedAt: now });

    const existing = await ctx.db
      .query("users")
      .withIndex("email", (q) => q.eq("email", normalized))
      .first();

    if (existing && isQuarantined(existing)) {
      throw new ConvexError("This account is not available.");
    }

    if (!existing) {
      const userId = await ctx.db.insert("users", {
        email: normalized,
        // The inbox just proved itself, so this address may link into an
        // OAuth account by e-mail later.
        emailVerificationTime: now,
        name: normalized.split("@")[0] || normalized,
        registrationPending: false,
      });
      await linkProviderAccount(ctx, userId, normalized);
      return { userId, created: true as const };
    }

    if (!existing.emailVerificationTime) {
      await ctx.db.patch(existing._id, { emailVerificationTime: now });
    }
    await linkProviderAccount(ctx, existing._id, normalized);
    return { userId: existing._id, created: false as const };
  },
});
