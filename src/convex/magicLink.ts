import { sha256 } from "@oslojs/crypto/sha2";
import { ConvexError, v } from "convex/values";
import { internal } from "./_generated/api";
import {
  action,
  internalMutation,
  internalQuery,
  query,
} from "./_generated/server";
import type { Id } from "./_generated/dataModel";
import { isQuarantined } from "./util";
import { sendGatewayMail } from "./archiveGateway";
import { renderMagicLinkEmail } from "./magicLinkTemplate";
import {
  MAGIC_LINK_UNVERIFIED_MESSAGE,
  buildMagicLink,
} from "../lib/magic-link";

/**
 * PASSWORDLESS MAGIC LINK — the sixth way into an account.
 *
 * Flow:
 *
 *   1. `requestMagicLink` looks up the address and checks that it is **verified**
 *      (`users.emailVerificationTime`). An unverified or unknown address is
 *      never mailed: the action answers `verified: false` and the UI shows the
 *      exact English notice.
 *   2. A verified address gets a 32-byte token. Only its SHA-256 digest is
 *      stored, it is single use and it expires in fifteen minutes.
 *   3. The e-mail carries `<APP_URL>/auth/magic?token=<TOKEN>` and is sent
 *      through the Archive Apps Script gateway.
 *   4. `/auth/magic` calls `inspectMagicLink` first (so an unverified account
 *      gets the status notice instead of a generic failure) and then
 *      `signIn("email-pin", { magicToken })`, whose provider branch consumes the
 *      token and mints the session.
 *
 * Nothing in this module returns a session, a token digest or an account's
 * private fields to an unauthenticated caller.
 */

const TOKEN_TTL_MS = 15 * 60 * 1000;
const RESEND_COOLDOWN_MS = 45 * 1000;
const MAX_ATTEMPTS = 5;
const EMAIL_RE = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;

export const MAGIC_LINK_EXPIRES_MINUTES = Math.round(TOKEN_TTL_MS / 60_000);

function normalizeEmail(raw: unknown): string {
  return String(raw ?? "").trim().toLowerCase();
}

function randomToken(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return Array.from(bytes)
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
}

/** Deterministic digest, hex encoded. Never stored without hashing first. */
function hashToken(token: string): string {
  return Array.from(sha256(new TextEncoder().encode(token)))
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
}

/** Public site origin used in the mailed link. */
function appUrl(): string {
  const configured = (
    process.env.APP_SITE_URL ??
    process.env.SITE_URL ??
    "https://thearchiveapp.vercel.app"
  ).trim();
  return configured.replace(/\/+$/, "");
}

/**
 * Does this address belong to a usable, verified account?
 *
 * Internal: the public action must decide before any mail is sent, and the
 * answer includes the user id.
 */
export const lookupEmailInternal = internalQuery({
  args: { email: v.string() },
  handler: async (ctx, { email }) => {
    const normalized = normalizeEmail(email);
    const user = await ctx.db
      .query("users")
      .withIndex("email", (q) => q.eq("email", normalized))
      .first();
    if (!user || isQuarantined(user)) {
      return { found: false, verified: false, quarantined: false, userId: null };
    }
    return {
      found: true,
      verified: !!user.emailVerificationTime,
      quarantined: false,
      userId: user._id,
    };
  },
});

/**
 * Create a link token for a verified address.
 *
 * One live token per address: issuing a new one retires the previous row, so a
 * forwarded older message cannot still sign in.
 */
export const issueToken = internalMutation({
  args: {
    email: v.string(),
    mode: v.union(v.literal("signIn"), v.literal("signUp")),
  },
  handler: async (ctx, { email, mode }) => {
    const normalized = normalizeEmail(email);
    const now = Date.now();
    const previous = await ctx.db
      .query("magicLinks")
      .withIndex("by_email", (q) => q.eq("email", normalized))
      .order("desc")
      .take(5);

    const lastIssued = previous.reduce(
      (latest, row) => Math.max(latest, row.createdAt),
      0,
    );
    if (lastIssued && now - lastIssued < RESEND_COOLDOWN_MS) {
      const seconds = Math.ceil(
        (RESEND_COOLDOWN_MS - (now - lastIssued)) / 1000,
      );
      throw new ConvexError(`Wait ${seconds}s before requesting another link.`);
    }

    for (const row of previous) {
      if (!row.consumedAt) await ctx.db.patch(row._id, { consumedAt: now });
    }

    const token = randomToken();
    const expiresAt = now + TOKEN_TTL_MS;
    const user = await ctx.db
      .query("users")
      .withIndex("email", (q) => q.eq("email", normalized))
      .first();

    await ctx.db.insert("magicLinks", {
      email: normalized,
      tokenHash: hashToken(token),
      mode,
      expiresAt,
      attempts: 0,
      createdAt: now,
      ...(user?.emailVerificationTime
        ? { verifiedAt: user.emailVerificationTime }
        : {}),
    });

    return { token, expiresAt, email: normalized };
  },
});

/** Retire a token whose mail never left, so a failed send is retryable. */
export const discardToken = internalMutation({
  args: { token: v.string() },
  handler: async (ctx, { token }) => {
    const digest = hashToken(token);
    const row = await ctx.db
      .query("magicLinks")
      .withIndex("by_tokenHash", (q) => q.eq("tokenHash", digest))
      .first();
    if (row) await ctx.db.patch(row._id, { consumedAt: Date.now() });
  },
});

/**
 * Public status check used by `/auth/magic`.
 *
 * Answers only what the status screen needs: whether the link can be used and
 * whether the account behind it is verified. The token is proof of possession,
 * so nothing here is a guess an outsider can make.
 */
export const inspectMagicLink = query({
  args: { token: v.string() },
  handler: async (ctx, { token }) => {
    const clean = String(token ?? "").trim();
    if (!clean) {
      return { state: "invalid" as const, verified: false, email: null };
    }
    const row = await ctx.db
      .query("magicLinks")
      .withIndex("by_tokenHash", (q) => q.eq("tokenHash", hashToken(clean)))
      .first();
    if (!row) return { state: "invalid" as const, verified: false, email: null };
    if (row.consumedAt) {
      return { state: "used" as const, verified: true, email: row.email };
    }
    if (row.expiresAt <= Date.now() || row.attempts >= MAX_ATTEMPTS) {
      return { state: "expired" as const, verified: true, email: row.email };
    }
    const user = await ctx.db
      .query("users")
      .withIndex("email", (q) => q.eq("email", row.email))
      .first();
    if (!user || isQuarantined(user)) {
      return { state: "invalid" as const, verified: false, email: null };
    }
    if (!user.emailVerificationTime) {
      return { state: "unverified" as const, verified: false, email: row.email };
    }
    return { state: "valid" as const, verified: true, email: row.email };
  },
});

/**
 * Consume a token and resolve its account. Called only by the `email-pin`
 * provider's `authorize`, so a browser can never mint a session from a token it
 * did not receive by e-mail.
 */
export const consumeMagicLink = internalMutation({
  args: { token: v.string() },
  handler: async (
    ctx,
    { token },
  ): Promise<{ userId: Id<"users"> | null }> => {
    const clean = String(token ?? "").trim();
    if (clean.length < 16) return { userId: null };
    const row = await ctx.db
      .query("magicLinks")
      .withIndex("by_tokenHash", (q) => q.eq("tokenHash", hashToken(clean)))
      .first();
    if (!row) return { userId: null };

    const now = Date.now();
    if (row.consumedAt) return { userId: null };
    if (row.expiresAt <= now || row.attempts >= MAX_ATTEMPTS) {
      await ctx.db.patch(row._id, { consumedAt: now });
      return { userId: null };
    }

    const user = await ctx.db
      .query("users")
      .withIndex("email", (q) => q.eq("email", row.email))
      .first();
    if (!user || isQuarantined(user)) {
      await ctx.db.patch(row._id, { consumedAt: now });
      return { userId: null };
    }
    // The verification rule is enforced at sign-in time too, so an account
    // un-verified after the mail was sent still cannot use the link.
    if (!user.emailVerificationTime) {
      await ctx.db.patch(row._id, {
        attempts: row.attempts + 1,
        consumedAt: now,
      });
      return { userId: null };
    }

    await ctx.db.patch(row._id, { consumedAt: now });

    // Make sure the address can sign in through the email-pin provider.
    const account = await ctx.db
      .query("authAccounts")
      .withIndex("providerAndAccountId", (q) =>
        q.eq("provider", "email-pin").eq("providerAccountId", row.email),
      )
      .unique();
    if (account) {
      if (account.userId !== user._id) {
        await ctx.db.patch(account._id, { userId: user._id });
      }
    } else {
      await ctx.db.insert("authAccounts", {
        userId: user._id,
        provider: "email-pin",
        providerAccountId: row.email,
      });
    }

    return { userId: user._id };
  },
});

/**
 * Send a magic link.
 *
 * The verified check happens **before** any mail leaves: an unverified (or
 * unknown) address gets `verified: false` and the exact English notice, never a
 * link. The account is not created here — an unverified address has nothing to
 * verify against.
 */
export const requestMagicLink = action({
  args: {
    email: v.string(),
    mode: v.optional(v.union(v.literal("signIn"), v.literal("signUp"))),
  },
  handler: async (
    ctx,
    { email, mode },
  ): Promise<{
    ok: boolean;
    verified: boolean;
    sent: boolean;
    message: string;
    expiresAt: number | null;
  }> => {
    const normalized = normalizeEmail(email);
    if (!EMAIL_RE.test(normalized)) {
      throw new ConvexError("Enter a valid email address, like you@example.com.");
    }

    const target = await ctx.runQuery(internal.magicLink.lookupEmailInternal, {
      email: normalized,
    });

    if (!target.found || !target.verified || target.quarantined) {
      return {
        ok: true,
        verified: false,
        sent: false,
        message: MAGIC_LINK_UNVERIFIED_MESSAGE,
        expiresAt: null,
      };
    }

    const issued = await ctx.runMutation(internal.magicLink.issueToken, {
      email: normalized,
      mode: mode ?? "signIn",
    });
    const link = buildMagicLink(appUrl(), issued.token);
    const mail = renderMagicLinkEmail({
      link,
      expiresMinutes: MAGIC_LINK_EXPIRES_MINUTES,
    });

    const delivery = await sendGatewayMail({
      to: normalized,
      subject: mail.subject,
      html: mail.html,
      text: mail.text,
      appTag: "magic-link",
      link,
    });

    if (!delivery.ok) {
      await ctx.runMutation(internal.magicLink.discardToken, {
        token: issued.token,
      });
      throw new ConvexError(delivery.message);
    }

    return {
      ok: true,
      verified: true,
      sent: true,
      message: `A one-time sign-in link was sent to ${normalized}.`,
      expiresAt: issued.expiresAt,
    };
  },
});

/** Exposed for the auth page so it can show the same lifetime. */
export const magicLinkSettings = query({
  args: {},
  handler: () => ({ expiresMinutes: MAGIC_LINK_EXPIRES_MINUTES }),
});
