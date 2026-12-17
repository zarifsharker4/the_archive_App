import { ConvexError, v } from "convex/values";
import { internal } from "./_generated/api";
import { httpAction } from "./_generated/server";
import { sha256Hex } from "./accountAuth";
import { isOwnerTag } from "./util";

/**
 * VECNA — the A_ccount door.
 *
 * `POST /vecna/account` is how the Vecna Android app signs a person in with
 * their A_ccount: email + six-digit PIN, nothing else. There is no sign-up and
 * no emailed code on this path — if the email has no A_ccount the app is told
 * to send the person to The Archive, which is the only place one can be made.
 *
 * On success it returns a bearer token (`ac_...`). Only the SHA-256 digest of
 * that token is stored (`accountSessions`), and `verify`/`signOut` use it.
 *
 * The existing Vecna link endpoint (`/vecna/link`, see `vecnaLink.ts`) and the
 * whole Discord bridge are untouched and independent of this route.
 */

/** The public path the Vecna app calls for A_ccount sign-in. */
export const ACCOUNT_PATH = "/vecna/account";

const APP = "vecna";

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type",
  "Cache-Control": "no-store",
};

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...CORS, "Content-Type": "application/json" },
  });
}

/** One sentence a phone can show verbatim. */
function messageOf(error: unknown): string {
  if (error instanceof ConvexError) {
    const data = error.data;
    if (typeof data === "string" && data.trim()) return data;
    if (data && typeof data === "object" && "message" in data) {
      const text = (data as { message?: unknown }).message;
      if (typeof text === "string" && text.trim()) return text;
    }
  }
  if (error instanceof Error && error.message) return error.message;
  return "Sign-in could not be completed. Try again.";
}

function normalizeEmail(raw: unknown): string {
  return String(raw ?? "").trim().toLowerCase();
}

export const accountDoorPreflight = httpAction(
  async () => new Response(null, { status: 204, headers: CORS }),
);

export const accountDoor = httpAction(async (ctx, request) => {
  let payload: Record<string, unknown> = {};
  try {
    const parsed = (await request.json()) as unknown;
    if (parsed && typeof parsed === "object") {
      payload = parsed as Record<string, unknown>;
    }
  } catch {
    return json({ ok: false, error: "bad_request", message: "Send a JSON body." }, 400);
  }

  const op = String(payload.op ?? "signIn").trim();

  // ── Sign in: email + 6-digit PIN → bearer token ──────────────────────
  if (op === "signIn") {
    const email = normalizeEmail(payload.email);
    const pin = String(payload.pin ?? "").trim();
    if (!email.includes("@")) {
      return json(
        { ok: false, error: "bad_request", message: "Enter a valid email address." },
        400,
      );
    }
    if (!/^\d{6}$/.test(pin)) {
      return json(
        { ok: false, error: "bad_request", message: "Your PIN is exactly six digits." },
        400,
      );
    }

    // Attempts are limited per address, before any hash is computed.
    const limit = await ctx.runMutation(internal.rateLimit.consume, {
      key: `vecna-account:${email}`,
      limit: 10,
      windowMs: 15 * 60 * 1000,
    });
    if (!limit.allowed) {
      return json(
        {
          ok: false,
          error: "rate_limited",
          message: "Too many attempts. Wait 15 minutes and try again.",
        },
        429,
      );
    }

    const account = await ctx.runQuery(
      internal.accountAuth.readAccountByEmailInternal,
      { email },
    );
    if (!account) {
      // The app must not offer sign-up: send the person to The Archive.
      return json(
        {
          ok: false,
          error: "no_account",
          message:
            "This email has no A_ccount. Create one in The Archive, then come back and sign in.",
        },
        403,
      );
    }

    let userId: string;
    try {
      const resolved = await ctx.runAction(
        internal.accountAuth.verifyPinForSignIn,
        { email, pin },
      );
      userId = String(resolved.userId);
    } catch (error) {
      return json(
        { ok: false, error: "sign_in_failed", message: messageOf(error) },
        401,
      );
    }

    const session = await ctx.runMutation(
      internal.accountAuth.issueAppSession,
      { accountId: account._id, app: APP },
    );
    const profile = (await ctx.runQuery(
      internal.accountAuth.archiveUserInternal,
      { userId: userId as never },
    )) as { tag: string; role: string; name: string } | null;
    const role = isOwnerTag(profile?.tag)
      ? ("dungeon_master" as const)
      : ("master" as const);
    const tag = profile?.tag || account.email;
    // The token Vecna stores is also its link credential for `/vecna/link`.
    await ctx.runMutation(internal.vecnaLink.registerAccountLinkInternal, {
      userId: userId as never,
      tokenHash: await sha256Hex(session.token),
      tokenHint: `…${session.token.slice(-4)}`,
      tag,
      role,
      label: "Vecna on Android (A_ccount)",
    });
    return json({
      ok: true,
      email: account.email,
      token: session.token,
      expiresAt: session.expiresAt,
      archiveUserId: userId,
      role,
      tag,
    });
  }

  // ── Verify: is this bearer token still good? ─────────────────────────
  if (op === "verify") {
    const token = String(payload.token ?? "").trim();
    if (!token) {
      return json({ ok: false, error: "bad_request", message: "Send a token." }, 400);
    }
    const session = await ctx.runMutation(
      internal.accountAuth.verifyAppSession,
      { token, app: APP },
    );
    if (!session) {
      return json(
        { ok: false, error: "invalid_token", message: "This session is no longer valid." },
        401,
      );
    }
    return json({
      ok: true,
      email: session.email,
      expiresAt: session.expiresAt,
      pinSet: session.pinSet,
      role: session.role,
      tag: session.tag || session.email,
    });
  }

  // ── Sign out: retire the token ───────────────────────────────────────
  if (op === "signOut") {
    const token = String(payload.token ?? "").trim();
    if (!token) {
      return json({ ok: false, error: "bad_request", message: "Send a token." }, 400);
    }
    const result = await ctx.runMutation(
      internal.accountAuth.revokeAppSession,
      { token },
    );
    return json({ ok: true, revoked: result.revoked });
  }

  return json(
    {
      ok: false,
      error: "unknown_op",
      message: "Use op signIn, verify or signOut.",
    },
    400,
  );
});

/** Kept for callers that want the validators without the handlers. */
export const accountOpValidator = v.optional(v.string());
