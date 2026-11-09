import { ConvexError, v } from "convex/values";
import { internalMutation } from "./_generated/server";
import { makePinHash, pinHashMatches } from "./util";

/**
 * Server-side state for the `email-otp` provider.
 *
 * A 6-digit code is generated cryptographically, stored only as
 * `salt$sha256(salt + code)`, and mailed by the provider through EmailJS. This
 * module owns everything a bare code store cannot:
 *
 *   • **Issuing** — one active code per address, valid for exactly 15 minutes.
 *     A 60-second cooldown and a hard 5-per-hour ceiling per address keep the
 *     sign-in screen from becoming a mail bomb, and every other still-usable
 *     code for the address is retired so exactly one code can ever work.
 *   • **Verifying** — scoped to the lower-cased address the code was issued to,
 *     single use, at most five wrong guesses, and an absolute expiry. A code
 *     for one inbox can never open another account.
 *   • **Hygiene** — a failed delivery deletes the undelivered row
 *     (`discardUnsentCode`), and rows older than a day are swept on the next
 *     issue, so the table cannot grow without bound.
 *
 * The plaintext code exists only in this mutation's return value (consumed
 * immediately by the provider action) and in the outbound EmailJS payload. It
 * is never written to the database, never logged, and never returned to a
 * client. Every rejection is a `ConvexError` with a sentence a user can act
 * on — no provider body, no stack, no internal id.
 */

/** The provider advertises 15 minutes; this store is the source of truth. */
export const EMAIL_CODE_TTL_MS = 15 * 60 * 1000;

/** Minimum gap between two code requests for the same address. */
const SEND_COOLDOWN_MS = 60 * 1000;

/** Hard ceiling on requests per address per rolling hour. */
const HOURLY_LIMIT = 5;

/** Wrong guesses allowed against one issued code. */
const MAX_ATTEMPTS = 5;

/** Undelivered / expired history older than this is swept on the next issue. */
const RETENTION_MS = 24 * 60 * 60 * 1000;

/** Bound on rows touched by one sweep or rate-limit query. */
const QUERY_LIMIT = HOURLY_LIMIT + 1;

const EMAIL_RE = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;

function normalizeEmail(raw: string): string {
  return raw.trim().toLowerCase();
}

function assertEmail(raw: string): string {
  const address = normalizeEmail(raw);
  if (address.length > 254 || !EMAIL_RE.test(address)) {
    throw new ConvexError("Enter a valid email address.");
  }
  return address;
}

/**
 * Uniformly random 6-digit code. Rejection sampling removes the tiny modulo
 * bias a plain `% 1_000_000` would introduce, so all one million codes are
 * equally likely.
 */
function sixDigitCode(): string {
  const ceiling = Math.floor(0xffff_ffff / 1_000_000) * 1_000_000;
  const buffer = new Uint32Array(1);
  let value = 0;
  do {
    crypto.getRandomValues(buffer);
    value = buffer[0];
  } while (value >= ceiling);
  return String(value % 1_000_000).padStart(6, "0");
}

function randomSalt(): string {
  return Array.from(crypto.getRandomValues(new Uint8Array(8)))
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
}

/**
 * Issue a code for an address, or refuse with a human-readable reason.
 *
 * Returns the plaintext exactly once — to the provider, which mails it. The row
 * is already persisted (hashed) and every older usable code is consumed, so a
 * delivery failure is handled by `discardUnsentCode` rather than by leaving a
 * usable code behind.
 */
export const issueCode = internalMutation({
  args: { email: v.string() },
  handler: async (ctx, { email }): Promise<{ code: string; expiresAt: number }> => {
    const address = assertEmail(email);
    const now = Date.now();

    // Sweep rows older than the retention window. Bounded so one issue can
    // never perform an unbounded amount of work.
    const history = await ctx.db
      .query("authEmailCodes")
      .withIndex("by_email_createdAt", (q) => q.eq("email", address))
      .take(50);
    for (const row of history) {
      if (now - row.createdAt > RETENTION_MS) await ctx.db.delete(row._id);
    }

    const recent = await ctx.db
      .query("authEmailCodes")
      .withIndex("by_email_createdAt", (q) =>
        q.eq("email", address).gte("createdAt", now - 60 * 60 * 1000),
      )
      .take(QUERY_LIMIT);

    if (recent.length >= HOURLY_LIMIT) {
      throw new ConvexError(
        "Too many verification codes requested for this email. Try again in an hour.",
      );
    }

    const newest = recent[recent.length - 1];
    if (newest) {
      const waitMs = SEND_COOLDOWN_MS - (now - newest.createdAt);
      if (waitMs > 0) {
        const seconds = Math.max(1, Math.ceil(waitMs / 1000));
        throw new ConvexError(
          `A code was just sent. Try again in ${seconds} second${seconds === 1 ? "" : "s"}.`,
        );
      }
    }

    // Exactly one code may ever be valid at a time.
    for (const row of recent) {
      if (!row.consumed) await ctx.db.patch(row._id, { consumed: true });
    }

    const code = sixDigitCode();
    const expiresAt = now + EMAIL_CODE_TTL_MS;
    await ctx.db.insert("authEmailCodes", {
      email: address,
      codeHash: makePinHash(randomSalt(), code),
      createdAt: now,
      expiresAt,
      attempts: 0,
      consumed: false,
    });

    return { code, expiresAt };
  },
});

/**
 * Verify a submitted code for an address.
 *
 * Consumes the code on success and after the attempt budget is exhausted.
 * Every branch throws a distinct, user-facing sentence; the caller never sees
 * the stored hash or how many rows exist.
 */
export const verifyCode = internalMutation({
  args: { email: v.string(), code: v.string() },
  handler: async (ctx, { email, code }): Promise<{ ok: true }> => {
    const address = assertEmail(email);
    const submitted = code.trim();
    if (!/^\d{6}$/.test(submitted)) {
      throw new ConvexError("Enter the 6-digit code from the email.");
    }

    const row = await ctx.db
      .query("authEmailCodes")
      .withIndex("by_email_createdAt", (q) => q.eq("email", address))
      .order("desc")
      .first();

    if (!row || row.consumed) {
      throw new ConvexError("That code has expired. Request a new one.");
    }
    if (row.expiresAt <= Date.now()) {
      await ctx.db.patch(row._id, { consumed: true });
      throw new ConvexError("That code has expired. Request a new one.");
    }
    if (row.attempts >= MAX_ATTEMPTS) {
      await ctx.db.patch(row._id, { consumed: true });
      throw new ConvexError(
        "Too many incorrect attempts for that code. Request a new one.",
      );
    }
    if (!pinHashMatches(row.codeHash, submitted)) {
      const attempts = row.attempts + 1;
      await ctx.db.patch(row._id, {
        attempts,
        ...(attempts >= MAX_ATTEMPTS ? { consumed: true } : {}),
      });
      throw new ConvexError(
        attempts >= MAX_ATTEMPTS
          ? "Too many incorrect attempts. Request a new code."
          : "That code did not work. Check it and try again.",
      );
    }

    await ctx.db.patch(row._id, { consumed: true, attempts: row.attempts + 1 });
    return { ok: true };
  },
});

/**
 * Drop the most recent code when its email could not be delivered.
 *
 * Without this a delivery outage would still leave a valid code in the table,
 * which is both confusing ("request a new one" is refused by the cooldown) and
 * a stale credential nobody can use.
 */
export const discardUnsentCode = internalMutation({
  args: { email: v.string() },
  handler: async (ctx, { email }) => {
    const address = normalizeEmail(email);
    const row = await ctx.db
      .query("authEmailCodes")
      .withIndex("by_email_createdAt", (q) => q.eq("email", address))
      .order("desc")
      .first();
    if (row && !row.consumed) {
      await ctx.db.delete(row._id);
      return { discarded: true };
    }
    return { discarded: false };
  },
});

/**
 * Diagnostic, internal only: how many codes an address requested in the last
 * hour. Never returns a hash or a code; useful when a user reports "it says too
 * many" after a failed delivery loop.
 */
export const usage = internalMutation({
  args: { email: v.string() },
  handler: async (ctx, { email }) => {
    const address = normalizeEmail(email);
    const now = Date.now();
    const rows = await ctx.db
      .query("authEmailCodes")
      .withIndex("by_email_createdAt", (q) =>
        q.eq("email", address).gte("createdAt", now - 60 * 60 * 1000),
      )
      .take(QUERY_LIMIT);
    const latest = rows[rows.length - 1];
    return {
      requestedLastHour: rows.length,
      hourlyLimit: HOURLY_LIMIT,
      cooldownSeconds: SEND_COOLDOWN_MS / 1000,
      nextAllowedInMs: latest
        ? Math.max(0, SEND_COOLDOWN_MS - (now - latest.createdAt))
        : 0,
    };
  },
});
