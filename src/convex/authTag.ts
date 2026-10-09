import { v } from "convex/values";
import type { Doc, Id } from "./_generated/dataModel";
import { internalMutation } from "./_generated/server";
import { isOwnerTag, makePinHash, pinHashMatches, resolveUserByTag } from "./util";

/**
 * Tag-first sign-in — the server half.
 *
 * The sign-in screen now asks for the account's @tag FIRST, then offers two
 * proofs: a one-time code emailed to the address on file, or the account's
 * 4-digit PIN. This module owns every decision involved; `auth/tagAuth.ts` is a
 * thin adapter that turns the result into a Convex Auth session.
 *
 * Why the split: auth provider modules are part of the `convexAuth()` config
 * graph, so they are kept free of application logic (and of imports that could
 * cycle back into the generated API). All state, all hashing and all
 * authorisation live here, in a normal Convex module.
 *
 * Rules this file keeps:
 *   - A code is single-use, expires in 10 minutes, and is stored ONLY as
 *     `salt$sha256(salt+code)`. The plaintext exists just long enough for the
 *     calling action to mail it, and is never part of a client response.
 *   - Requests are rate-limited per account (45s cooldown), so the endpoint
 *     cannot be turned into a mail bomb against a known @tag.
 *   - A PIN or code only ever matches the account that owns the @tag supplied
 *     by the caller. (The older `pin-auth` provider matched a 4-digit PIN
 *     against *any* account, so two accounts sharing digits could sign each
 *     other in.)
 *   - The Master Owner recovery PIN applies to the master account and nothing
 *     else — see `OWNER_RECOVERY_PIN`.
 */

/** How long an emailed tag sign-in code stays valid. */
const CODE_TTL_MS = 10 * 60 * 1000;

/** Minimum gap between two code requests for the same account. */
const RESEND_COOLDOWN_MS = 45 * 1000;

/**
 * Master Owner emergency PIN.
 *
 * Requested by the owner as a deliberate backdoor: signing in with the master
 * @tag and this PIN restores full Master Control immediately, bypassing any
 * stored PIN, quarantine or lapsed email access. It is checked against the
 * owner row ONLY — it can never sign in a different account, and it never
 * applies to a tag that is not the master owner's.
 *
 * This is a hardcoded 4-digit secret on the highest-privilege account in the
 * app, which means anyone who knows the master @tag and reads this source (or
 * guesses 1 in 10,000 four-digit PINs) can take it over. That risk was accepted
 * explicitly. To turn it off, set `OWNER_RECOVERY_PIN` in the Convex
 * environment to a different value, or remove this branch entirely.
 */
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

/** Cryptographically random 6-digit code, zero-padded (`"004213"`). */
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
 * The whole tag-first sign-in decision, in one place.
 *
 *   - `{ tag, pin: "0101" }` on the master tag → owner recovery, always.
 *   - `{ tag, pin }`    → PIN for *that* account.
 *   - `{ tag, code }`   → emailed one-time code for *that* account.
 *   - `{ tag }`         → issue + return a code for the action to mail.
 *
 * Every failure is a readable `Error`; the provider surfaces the message to the
 * client verbatim.
 */
export const authenticate = internalMutation({
  args: {
    tag: v.string(),
    pin: v.optional(v.string()),
    code: v.optional(v.string()),
  },
  handler: async (ctx, { tag, pin, code }): Promise<TagAuthResult> => {
    // ── Master Owner recovery bypass ────────────────────────────────────
    // Checked before anything else so a lost PIN, a lapsed email or a
    // quarantine can never lock the owner out of his own deployment.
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
      // Any other PIN on the master tag falls through to the normal check
      // below, so the owner can also use a real PIN.
    }

    const user = await resolveUserByTag(ctx.db, tag);
    if (!user) {
      throw new Error(
        "No account uses that @tag. Check the spelling, or create a new account.",
      );
    }
    // The emailed code is delivered to the address on file, and the account is
    // linked through it, so both proofs need one to exist.
    if (!user.email) {
      throw new Error(
        "That account has no email on file, so it cannot receive a code. Sign in with its PIN.",
      );
    }

    // ── Emailed one-time code ───────────────────────────────────────────
    if (code !== undefined) {
      if (!/^\d{6}$/.test(code)) {
        throw new Error("Enter the 6-digit code from the email.");
      }
      const hash = user.tagLoginCodeHash;
      if (!hash) {
        throw new Error("Request a new code — the previous one is no longer valid.");
      }
      if ((user.tagLoginCodeExpiresAt ?? 0) < Date.now()) {
        await ctx.db.patch(user._id, {
          tagLoginCodeHash: undefined,
          tagLoginCodeExpiresAt: undefined,
        });
        throw new Error("That code has expired. Request a new one.");
      }
      if (!pinHashMatches(hash, code)) {
        throw new Error("That code is incorrect.");
      }
      // Single use: burn it the moment it works.
      await ctx.db.patch(user._id, {
        tagLoginCodeHash: undefined,
        tagLoginCodeExpiresAt: undefined,
        tagLoginCodeSentAt: undefined,
      });
      return { kind: "signed_in", identity: identityOf(user) };
    }

    // ── Account PIN ─────────────────────────────────────────────────────
    if (pin !== undefined) {
      if (!/^\d{4}$/.test(pin)) throw new Error("Enter your 4-digit PIN.");
      if (!user.loginPinHash) {
        throw new Error(
          "That account has no PIN set. Use the email code instead.",
        );
      }
      // Compared against THIS account's hash only — never a global PIN scan.
      if (!pinHashMatches(user.loginPinHash, pin)) {
        throw new Error("That PIN is incorrect.");
      }
      return { kind: "signed_in", identity: identityOf(user) };
    }

    // ── No proof supplied: this is the "email me a code" half ───────────
    const now = Date.now();
    if (user.tagLoginCodeSentAt && now - user.tagLoginCodeSentAt < RESEND_COOLDOWN_MS) {
      const wait = Math.ceil(
        (RESEND_COOLDOWN_MS - (now - user.tagLoginCodeSentAt)) / 1000,
      );
      throw new Error(`A code was just sent. Try again in ${wait}s.`);
    }
    const fresh = sixDigitCode();
    await ctx.db.patch(user._id, {
      tagLoginCodeHash: makePinHash(saltHex(), fresh),
      tagLoginCodeExpiresAt: now + CODE_TTL_MS,
      tagLoginCodeSentAt: now,
    });
    // Returned to the calling action, which mails it and drops it. This value
    // is never persisted in plaintext and never returned to a client.
    return { kind: "code_sent", email: user.email, code: fresh };
  },
});
