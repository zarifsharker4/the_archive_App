import { ConvexError, v } from "convex/values";
import type { Doc, Id } from "./_generated/dataModel";
import { internalMutation } from "./_generated/server";
import {
  GUEST_TAG_PREFIX,
  TAG_RE,
  findUserByTagIndexed,
  isOwnerTag,
  isStaleReservation,
  makePinHash,
  normalizeTag,
  pinHashMatches,
  resolveUserByTag,
} from "./util";

/** Basic shape check for the address a new account registers with. */
const EMAIL_RE = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;

/**
 * Tag-first sign-in — the server half.
 *
 * The sign-in screen now asks for the account's @tag FIRST, then offers two
 * proofs: a one-time code emailed to the address on file, or the account's
 * 4-digit PIN. This module owns every decision involved; `auth/tagAuth.ts` is a
 * thin adapter that turns the result into a Convex Auth session.
 *
 * Rules this file keeps:
 *   - A code is single-use, expires in 10 minutes, and is stored ONLY as
 *     `salt$sha256(salt+code)`. The plaintext exists just long enough for the
 *     calling action to mail it, and is never part of a client response.
 *   - Requests are rate-limited per account (45s cooldown), so the endpoint
 *     cannot be turned into a mail bomb against a known @tag.
 *   - A PIN or code only ever matches the account that owns the @tag supplied
 *     by the caller.
 *   - The Dungeon Master recovery PIN applies to the master account and nothing
 *     else — see `OWNER_RECOVERY_PIN`.
 *
 * Every failure is a readable `ConvexError` so the client sees a message instead
 * of an uncaught internal error, and a single bad attempt never tears down a
 * session outside of Convex Auth itself.
 */

/** How long an emailed tag sign-in code stays valid. */
const CODE_TTL_MS = 10 * 60 * 1000;

/** Minimum gap between two code requests for the same account. */
const RESEND_COOLDOWN_MS = 45 * 1000;

/** Dungeon Master emergency PIN. */
export const OWNER_RECOVERY_PIN = "0101";

export interface TagIdentity {
  userId: Id<"users">;
  email: string | null;
  name: string | null;
  image: string | null;
}

/** The wire result the `tag-auth` provider turns into a session (or an email). */
export type TagAuthResult =
  | { kind: "signed_in"; identity: TagIdentity }
  | { kind: "code_sent"; email: string; code: string };

function identityOf(user: Doc<"users">): TagIdentity {
  return {
    userId: user._id,
    email: user.email ?? null,
    name: user.name ?? null,
    image: user.image ?? null,
  };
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
 * Drop a pending tag sign-in code after its email could not be delivered.
 *
 * `authenticate` stamps `tagLoginCodeSentAt` before the provider mails the
 * code, so a failed send would otherwise leave both a stale credential and a
 * 45-second cooldown that blocks the retry. Lookup is by @tag (the canonical
 * handle) with the address as a fallback, because the provider only carries the
 * raw tag string it was given.
 */
export const clearLoginCode = internalMutation({
  args: { tag: v.string(), email: v.optional(v.string()) },
  handler: async (ctx, { tag, email }) => {
    const normalized = normalizeTag(tag);
    const user = await ctx.db
      .query("users")
      .withIndex("by_tag", (q) => q.eq("tag", normalized))
      .first();
    const address = email?.trim().toLowerCase();
    const fallback =
      !user && address
        ? await ctx.db
            .query("users")
            .withIndex("email", (q) => q.eq("email", address))
            .first()
        : null;
    const target = user ?? fallback;
    if (!target || !target.tagLoginCodeHash) return { cleared: false };
    await ctx.db.patch(target._id, {
      tagLoginCodeHash: undefined,
      tagLoginCodeExpiresAt: undefined,
      tagLoginCodeSentAt: undefined,
    });
    return { cleared: true };
  },
});

export const authenticate = internalMutation({
  args: {
    tag: v.string(),
    pin: v.optional(v.string()),
    code: v.optional(v.string()),
    /** Address supplied by the "Create Account" screen. */
    email: v.optional(v.string()),
    /** "register" runs the sign-up path; anything else is a normal sign-in. */
    intent: v.optional(v.string()),
  },
  handler: async (ctx, { tag, pin, code, email, intent }): Promise<TagAuthResult> => {
    // ── Registration (Create Account) ──────────────────────────────────
    //
    // The sign-up screen used to call the sign-in path with a brand-new tag,
    // which could only ever answer "No account uses that tag" — the flow was a
    // hard dead end. Registration is now explicit and two-step: the first call
    // COMMITS the @tag and the email to the database and mails the one-time
    // code, the second call verifies that code and signs the new account in.
    // Until the second call succeeds there is no session, so the dashboard can
    // never render off a half-finished registration.
    if (intent === "register") {
      const candidate = normalizeTag(tag).toLowerCase();
      if (!TAG_RE.test(candidate)) {
        throw new ConvexError(
          "Tags start with @ and use letters or digits — no spaces.",
        );
      }
      if (candidate.startsWith(GUEST_TAG_PREFIX)) {
        throw new ConvexError(
          "Handles beginning with @guest_ are reserved for guest sessions.",
        );
      }

      // Index-only: registering must answer instantly.
      const reserved = await findUserByTagIndexed(ctx.db, candidate);
      if (reserved && !isStaleReservation(reserved)) {
        throw new ConvexError(`${candidate} is already taken. Pick another tag.`);
      }

      if (code === undefined) {
        const cleanEmail = String(email ?? "").trim().toLowerCase();
        if (!EMAIL_RE.test(cleanEmail)) {
          throw new ConvexError("Enter a valid email address.");
        }
        const emailOwner = await ctx.db
          .query("users")
          .withIndex("email", (q) => q.eq("email", cleanEmail))
          .first();
        if (emailOwner && !isStaleReservation(emailOwner)) {
          throw new ConvexError(
            "An account already uses that email. Sign in to it instead.",
          );
        }

        const fresh = sixDigitCode();
        const reservation = {
          tag: candidate,
          email: cleanEmail,
          registrationPending: true,
          tagLoginCodeHash: makePinHash(saltHex(), fresh),
          tagLoginCodeExpiresAt: Date.now() + CODE_TTL_MS,
          tagLoginCodeSentAt: Date.now(),
        };
        if (reserved) {
          // An abandoned reservation for the same handle is reclaimed rather
          // than left to block a real registration.
          await ctx.db.patch(reserved._id, reservation);
        } else {
          await ctx.db.insert("users", {
            ...reservation,
            name: candidate.slice(1),
          });
        }
        return { kind: "code_sent", email: cleanEmail, code: fresh };
      }

      // Second call: verify the mailed code and activate the reservation.
      if (!reserved) {
        throw new ConvexError(
          "That registration is no longer available. Start again.",
        );
      }
      const cleanCode = String(code).trim();
      if (!/^\d{6}$/.test(cleanCode)) {
        throw new ConvexError("Enter the 6-digit code from the email.");
      }
      const codeHash = reserved.tagLoginCodeHash;
      if (!codeHash || (reserved.tagLoginCodeExpiresAt ?? 0) < Date.now()) {
        throw new ConvexError("That code has expired. Request a new one.");
      }
      if (!pinHashMatches(codeHash, cleanCode)) {
        throw new ConvexError("That code is incorrect.");
      }
      await ctx.db.patch(reserved._id, {
        registrationPending: undefined,
        emailVerificationTime: Date.now(),
        tagLoginCodeHash: undefined,
        tagLoginCodeExpiresAt: undefined,
        tagLoginCodeSentAt: undefined,
      });
      return { kind: "signed_in", identity: identityOf(reserved) };
    }

    // Dungeon Master recovery bypass — checked first.
    if (pin && isOwnerTag(tag)) {
      const owner = await resolveUserByTag(ctx.db, tag, { includeQuarantined: true });
      if (owner && pin === OWNER_RECOVERY_PIN) {
        await ctx.db.patch(owner._id, {
          role: "master_owner",
          quarantined: undefined,
          quarantinedAt: undefined,
          quarantinedBy: undefined,
          quarantineReason: undefined,
        });
        return { kind: "signed_in", identity: identityOf(owner) };
      }
    }

    const user = await resolveUserByTag(ctx.db, tag);
    if (!user) {
      throw new ConvexError(
        "No account uses that tag. Check the spelling, or create a new account.",
      );
    }

    if (!user.email) {
      throw new ConvexError(
        "That account has no email on file, so it cannot receive a code. Sign in with its PIN.",
      );
    }

    // Emailed one-time code.
    if (code !== undefined) {
      const cleanCode = String(code ?? "").trim();
      if (!/^\d{6}$/.test(cleanCode)) {
        throw new ConvexError("Enter the 6-digit code from the email.");
      }
      const hash = user.tagLoginCodeHash;
      if (!hash) {
        throw new ConvexError("Request a new code — the previous one is no longer valid.");
      }
      if ((user.tagLoginCodeExpiresAt ?? 0) < Date.now()) {
        await ctx.db.patch(user._id, {
          tagLoginCodeHash: undefined,
          tagLoginCodeExpiresAt: undefined,
          tagLoginCodeSentAt: undefined,
        });
        throw new ConvexError("That code has expired. Request a new one.");
      }
      if (!pinHashMatches(hash, cleanCode)) {
        throw new ConvexError("That code is incorrect.");
      }
      // Single use.
      await ctx.db.patch(user._id, {
        tagLoginCodeHash: undefined,
        tagLoginCodeExpiresAt: undefined,
        tagLoginCodeSentAt: undefined,
      });
      return { kind: "signed_in", identity: identityOf(user) };
    }

    // Account PIN.
    if (pin !== undefined) {
      const cleanPin = String(pin ?? "").trim();
      if (!/^\d{4}$/.test(cleanPin)) {
        throw new ConvexError("Enter your 4-digit PIN.");
      }
      if (!user.loginPinHash) {
        throw new ConvexError(
          "That account has no PIN set. Use the email code instead.",
        );
      }
      if (!pinHashMatches(user.loginPinHash, cleanPin)) {
        throw new ConvexError("That PIN is incorrect.");
      }
      return { kind: "signed_in", identity: identityOf(user) };
    }

    // No proof supplied: issue a code.
    const now = Date.now();
    if (user.tagLoginCodeSentAt && now - user.tagLoginCodeSentAt < RESEND_COOLDOWN_MS) {
      const wait = Math.ceil(
        (RESEND_COOLDOWN_MS - (now - user.tagLoginCodeSentAt)) / 1000,
      );
      throw new ConvexError(`A code was just sent. Try again in ${wait}s.`);
    }
    const fresh = sixDigitCode();
    await ctx.db.patch(user._id, {
      tagLoginCodeHash: makePinHash(saltHex(), fresh),
      tagLoginCodeExpiresAt: now + CODE_TTL_MS,
      tagLoginCodeSentAt: now,
    });
    return { kind: "code_sent", email: user.email, code: fresh };
  },
});
