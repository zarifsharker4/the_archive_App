import { ConvexError, v } from "convex/values";
import { action, internalMutation } from "./_generated/server";
import { internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { makePinHash, pinHashMatches } from "./util";

/**
 * 6-digit email codes — the server half of sign-in.
 *
 * The visitor types an address, Brevo mails six digits, and typing those digits
 * back is what proves the inbox. There is no link to open, so nothing can bounce
 * between `/auth` and the app, and a code can be completed on any device.
 *
 * Rules this file keeps, and why:
 *   - The code is stored ONLY as `salt$sha256(salt+code)` (the same primitive
 *     the account PIN uses). A leaked row is not a usable credential.
 *   - A code is single-use and expires in 10 minutes.
 *   - Five wrong attempts retire the code, so six digits cannot be brute-forced
 *     inside their 10-minute window.
 *   - One request per 45 seconds and at most six per hour per address, so the
 *     endpoint cannot be turned into a mail bomb.
 *   - Issuing a new code retires every earlier live code for that address.
 *
 * `auth/emailOtpProvider.ts` turns a verified code into a Convex session.
 */

/** How long an emailed code stays valid. Mirrored by the email template. */
const CODE_TTL_MS = 10 * 60 * 1000;

/** Minimum gap between two code requests for the same address. */
export const RESEND_COOLDOWN_MS = 45 * 1000;

/** Requests allowed per address in a rolling hour. */
const MAX_CODES_PER_HOUR = 6;

/** Wrong guesses allowed before the code is retired. */
const MAX_ATTEMPTS = 5;

/** Codes older than this are pruned; nothing else ever needs them. */
const RETENTION_MS = 24 * 60 * 60 * 1000;

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function normalizeOtpEmail(raw: unknown): string {
  return String(raw ?? "").trim().toLowerCase();
}

/** Digits only, exactly six — the same normalisation the client applies. */
export function normalizeOtpCode(raw: unknown): string {
  const digits = String(raw ?? "").replace(/\D/g, "");
  return digits.slice(0, 6);
}

/** Cryptographically random 6-digit code, zero-padded. */
function sixDigitCode(): string {
  const bytes = crypto.getRandomValues(new Uint32Array(1));
  return String(bytes[0] % 1_000_000).padStart(6, "0");
}

function saltHex(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(4));
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

/**
 * Store a fresh code for an address and hand the plaintext back to the caller
 * (the action that mails it). The plaintext is never persisted.
 */
export const issueCode = internalMutation({
  args: {
    email: v.string(),
    mode: v.union(v.literal("signIn"), v.literal("signUp")),
  },
  handler: async (ctx, { email, mode }) => {
    const now = Date.now();
    const existing = await ctx.db
      .query("emailOtpCodes")
      .withIndex("by_email", (q) => q.eq("email", email))
      .collect();

    // Prune anything past retention while we are already here.
    for (const row of existing) {
      if (now - row.createdAt > RETENTION_MS) await ctx.db.delete(row._id);
    }

    const live = existing.filter((row) => now - row.createdAt <= RETENTION_MS);
    const latest = live.reduce<typeof live[number] | null>(
      (newest, row) => (!newest || row.createdAt > newest.createdAt ? row : newest),
      null,
    );

    if (latest) {
      const waited = now - latest.createdAt;
      if (waited < RESEND_COOLDOWN_MS) {
        const seconds = Math.ceil((RESEND_COOLDOWN_MS - waited) / 1000);
        throw new ConvexError(
          `Give it ${seconds}s before requesting another code.`,
        );
      }
    }

    const lastHour = live.filter((row) => now - row.createdAt <= 60 * 60 * 1000);
    if (lastHour.length >= MAX_CODES_PER_HOUR) {
      throw new ConvexError(
        "Too many codes requested for this address. Try again in an hour.",
      );
    }

    // One live code at a time: a resent code must invalidate the previous one.
    for (const row of live) {
      if (!row.consumedAt) await ctx.db.patch(row._id, { consumedAt: now });
    }

    const code = sixDigitCode();
    await ctx.db.insert("emailOtpCodes", {
      email,
      mode,
      codeHash: makePinHash(saltHex(), code),
      expiresAt: now + CODE_TTL_MS,
      attempts: 0,
      createdAt: now,
    });

    return { code, expiresAt: now + CODE_TTL_MS };
  },
});

/** Retire an address's live codes — used when delivery itself failed. */
export const discardCode = internalMutation({
  args: { email: v.string() },
  handler: async (ctx, { email }) => {
    const now = Date.now();
    const rows = await ctx.db
      .query("emailOtpCodes")
      .withIndex("by_email", (q) => q.eq("email", email))
      .collect();
    for (const row of rows) {
      if (!row.consumedAt) await ctx.db.patch(row._id, { consumedAt: now });
    }
  },
});

/**
 * Verdict of a typed code. Returned, never thrown.
 *
 * Convex rolls a mutation back when its handler throws, so the attempt counter
 * (and the `consumedAt` retirement) written just before a `throw` was never
 * persisted: the counter looked stuck at zero and the code was never retired.
 * Verification therefore RETURNS its verdict, and the provider raises the
 * message outside this transaction.
 */
export type ConsumeCodeResult =
  | { ok: true; email: string }
  | { ok: false; message: string; remaining: number | null };

/**
 * Verify a typed code — single use, expiring, attempt-capped.
 *
 * Called only by the `email-otp` provider, so the code is checked inside the
 * same request that mints the session: a valid code cannot be replayed, and a
 * wrong one never reaches a response body.
 */
export const consumeCode = internalMutation({
  args: { email: v.string(), code: v.string() },
  handler: async (ctx, { email, code }): Promise<ConsumeCodeResult> => {
    const address = normalizeOtpEmail(email);
    const clean = normalizeOtpCode(code);
    if (!EMAIL_RE.test(address)) {
      return {
        ok: false,
        message: "Enter a valid email address.",
        remaining: null,
      };
    }
    if (clean.length !== 6) {
      return {
        ok: false,
        message: "Enter the 6-digit code from the email.",
        remaining: null,
      };
    }

    const rows = await ctx.db
      .query("emailOtpCodes")
      .withIndex("by_email", (q) => q.eq("email", address))
      .collect();
    const latest = rows.reduce<typeof rows[number] | null>(
      (newest, row) => (!newest || row.createdAt > newest.createdAt ? row : newest),
      null,
    );

    if (!latest || latest.consumedAt) {
      return {
        ok: false,
        message: "That code is no longer valid. Request a new one.",
        remaining: null,
      };
    }
    if (latest.expiresAt < Date.now()) {
      await ctx.db.patch(latest._id, { consumedAt: Date.now() });
      return {
        ok: false,
        message: "That code expired. Request a new one.",
        remaining: 0,
      };
    }

    const attempts = latest.attempts ?? 0;
    if (attempts >= MAX_ATTEMPTS) {
      await ctx.db.patch(latest._id, { consumedAt: Date.now() });
      return {
        ok: false,
        message: "Too many wrong attempts. Request a new code.",
        remaining: 0,
      };
    }
    if (!pinHashMatches(latest.codeHash, clean)) {
      // Count the wrong guess, then retire the code on the very last try so a
      // six-digit code can never be brute-forced inside its 10-minute window.
      const next = attempts + 1;
      const remaining = Math.max(0, MAX_ATTEMPTS - next);
      await ctx.db.patch(
        latest._id,
        remaining === 0
          ? { attempts: next, consumedAt: Date.now() }
          : { attempts: next },
      );
      return {
        ok: false,
        remaining,
        message:
          remaining > 0
            ? `That code is not correct. ${remaining} attempt${remaining === 1 ? "" : "s"} left.`
            : "That code is not correct. Too many wrong attempts \u2014 request a new code.",
      };
    }

    await ctx.db.patch(latest._id, { consumedAt: Date.now() });
    return { ok: true, email: address };
  },
});

/**
 * Public: mail a 6-digit code.
 *
 * Order matters — store, mail, and only keep the code if Brevo accepted it. A
 * delivery failure therefore leaves no unusable code behind and reports the
 * real reason (missing key, unverified sender, quota) to the sign-in screen.
 */
export const requestCode = action({
  args: {
    email: v.string(),
    mode: v.union(v.literal("signIn"), v.literal("signUp")),
  },
  handler: async (ctx, { email, mode }): Promise<{ email: string; expiresInSeconds: number }> => {
    const address = normalizeOtpEmail(email);
    if (!EMAIL_RE.test(address)) {
      throw new ConvexError("Enter a valid email address.");
    }

    const { code } = (await ctx.runMutation(internal.emailOtp.issueCode, {
      email: address,
      mode,
    })) as { code: string };

    try {
      await ctx.runAction(internal.brevo.sendOtpEmail, {
        email: address,
        code,
        mode,
      });
    } catch (err) {
      await ctx.runMutation(internal.emailOtp.discardCode, { email: address });
      const message =
        err instanceof Error ? err.message : "The email could not be sent.";
      throw new ConvexError(message.slice(0, 280));
    }

    return { email: address, expiresInSeconds: CODE_TTL_MS / 1000 };
  },
});

/**
 * Which user row (if any) already owns this address, for the provider.
 *
 * Kept internal: the provider is the only caller, and a public version would be
 * an address-enumeration endpoint.
 */
export type EmailOtpAccount = Id<"users"> | null;
