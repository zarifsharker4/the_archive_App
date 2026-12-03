"use node";

import { ConvexError, v } from "convex/values";
import { internal } from "./_generated/api";
import { action } from "./_generated/server";
import { renderArchiveOtpEmail } from "./emailOtpTemplate";
import { ARCHIVE_GATEWAY_URL, gatewayMailBody } from "./archiveGateway";
import {
  ARCHIVE_DISPLAY_NAME,
  ARCHIVE_EMAIL_THEME,
  archiveAppUrl,
  archiveSupportEmail,
} from "./emailTheme";

/**
 * The Archive's e-mail OTP sender.
 *
 * Delivery runs entirely server-side (this is a Convex action, not a browser
 * call), which is what makes it reliable:
 *   • Google Apps Script answers `/exec` with a 302 to
 *     `script.googleusercontent.com`; a server-side `fetch` follows that
 *     redirect and reads the JSON body, with no CORS preflight and no opaque
 *     response to guess at.
 *   • `OTP_API_KEY` stays on the deployment; the browser never sees it.
 *   • The code is generated, hashed and stored by `emailOtpAuth.startChallenge`;
 *     this file only carries the plaintext to the mailer.
 *
 * Payload the Apps Script `doPost` receives (exactly as specified):
 *   { apiKey, email, otp, purpose, expiresMinutes, brandName, link? }
 * plus `html` and `text`, which the reference sender
 * (`scripts/apps-script/archive-otp-sender.gs`) uses verbatim so the inbox
 * always shows The Archive's own dark-retro template. Scripts that ignore the
 * two extra keys still work — they build their own copy of the same template.
 *
 * Reply the deployed script actually returns (verified against the live
 * deployment):
 *   { ok: true, sentTo: "you@example.com", expiresMinutes: 15 }
 *   { ok: false, error: "Invalid email address" }
 * `GET /exec` is a mail-free health check that answers
 * `{ ok: true, service: "the-archive-otp-mailer", status: "online" }`.
 */

/**
 * Deployment ID of the dedicated Archive e-mail account's Apps Script web app.
 *
 * This is the ONE place the id lives in the codebase. The browser never needs
 * it (the sender is a server action), so there is no client copy to drift.
 * Set `OTP_WEB_APP_URL` on the Convex deployment to point at a different
 * deployment (for example a staging mailbox) without touching code.
 */
export const OTP_DEPLOYMENT_ID =
  "AKfycbzbwcPwh1cLjiMC_9Bd9bZCgVvWzQckaMXMwHJaLYnhmYqV7hG8JLvR0AlZul44offRNw";

const DEFAULT_WEB_APP_URL = `https://script.google.com/macros/s/${OTP_DEPLOYMENT_ID}/exec`;

/** Network ceiling for one delivery attempt. */
const SEND_TIMEOUT_MS = 20_000;

const EMAIL_RE = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;

const BRAND_NAME = ARCHIVE_DISPLAY_NAME;

/**
 * Presentation fields the app sends to the generic mail service.
 *
 * The Apps Script `generic-mail-service.gs` renders these dynamically when a
 * caller sends no HTML, so the sender site, support inbox and theme all match
 * the house template instead of a script-local copy.
 */
const SENDER_SITE = archiveAppUrl();
const SENDER_EMAIL = archiveSupportEmail();
const SUPPORT_EMAIL = archiveSupportEmail();
const APP_ICON = `${SENDER_SITE}/the-archive-logo.svg`;
const APP_TAG = "email-otp";
const APP_THEME = ARCHIVE_EMAIL_THEME;

/** Copy shown in the e-mail badge, per purpose. */
function purposeFor(mode: "signIn" | "signUp"): string {
  return mode === "signUp"
    ? "Verify your account through email OTP"
    : "Sign in to The Archive through email OTP";
}

/**
 * The one message shown when Google refuses the web app itself.
 *
 * This is a deployment-permission problem, not a visitor mistake, so it names
 * the exact Apps Script control to change instead of saying "try again".
 */
const DEPLOYMENT_BLOCKED =
  "The Archive's e-mail OTP sender is not reachable right now. The Apps Script web app must be deployed with “Execute as: Me” and “Who has access: Anyone”, then redeployed as a new version of the same deployment. Until that is done no code can be sent.";

type AppsScriptReply = {
  ok?: boolean;
  success?: boolean;
  error?: string;
  message?: string;
  /** Address the script says it mailed, when it reports one. */
  sentTo?: string;
  /** Lifetime the script applied, when it reports one. */
  expiresMinutes?: number;
};

/**
 * Narrow an unknown JSON value to the reply shape without trusting it.
 *
 * The verified gateway wraps its result as `{ ok, data: { sentTo } }`, while
 * the dedicated OTP sender answers flat (`{ ok, sentTo }`). Both are read here
 * so one sender can serve either deployment.
 */
function readReply(value: unknown): AppsScriptReply | null {
  if (!value || typeof value !== "object") return null;
  const record = value as Record<string, unknown>;
  const data =
    record.data && typeof record.data === "object"
      ? (record.data as Record<string, unknown>)
      : {};
  const text = (key: string): string | undefined => {
    if (typeof record[key] === "string") return record[key] as string;
    if (typeof data[key] === "string") return data[key] as string;
    return undefined;
  };
  return {
    ok: typeof record.ok === "boolean" ? record.ok : undefined,
    success:
      typeof record.success === "boolean" ? record.success : undefined,
    error: text("error"),
    message: text("message"),
    sentTo: text("sentTo"),
    expiresMinutes:
      typeof record.expiresMinutes === "number"
        ? record.expiresMinutes
        : typeof data.expiresMinutes === "number"
          ? data.expiresMinutes
          : undefined,
  };
}

/** True when the body is Google's own sign-in / not-found page. */
function looksLikeGoogleGate(body: string): boolean {
  const head = body.slice(0, 2000).toLowerCase();
  return (
    head.includes("accounts.google.com") ||
    head.includes("unable to open the file") ||
    head.includes("<!doctype html") ||
    head.includes("<html")
  );
}

/**
 * Ask Apps Script to mail one code.
 *
 * Returns the reply or throws a `ConvexError` carrying a sentence the panel can
 * show verbatim. Every failure path also retires the challenge so no valid code
 * outlives a failed delivery.
 */
export const requestEmailOtp = action({
  args: {
    email: v.string(),
    mode: v.union(v.literal("signIn"), v.literal("signUp")),
  },
  handler: async (
    ctx,
    { email, mode },
  ): Promise<{
    ok: true;
    email: string;
    challengeId: string;
    expiresAt: number;
    resendCooldownSeconds: number;
    deploymentId: string;
  }> => {
    const normalized = email.trim().toLowerCase();
    if (!EMAIL_RE.test(normalized)) {
      throw new ConvexError(
        "Enter a valid email address, like you@example.com.",
      );
    }

    const challenge = await ctx.runMutation(
      internal.emailOtpAuth.startChallenge,
      { email: normalized, mode },
    );

    const webAppUrl =
      (process.env.OTP_WEB_APP_URL ?? "").trim() || DEFAULT_WEB_APP_URL;
    const purpose = purposeFor(mode);

    const { html, text, subject } = renderArchiveOtpEmail({
      code: challenge.code,
      email: normalized,
      purpose,
      expiresMinutes: Math.round(
        (challenge.expiresAt - Date.now()) / 60_000,
      ),
      brandName: BRAND_NAME.toUpperCase(),
    });

    const discard = async () => {
      try {
        await ctx.runMutation(internal.emailOtpAuth.discardChallenge, {
          challengeId: challenge.challengeId,
        });
      } catch {
        /* the challenge expires on its own even if this cleanup fails */
      }
    };

    /**
     * Delivery routes, in order.
     *
     * The supplied Archive gateway is the primary mail service; the dedicated
     * OTP deployment remains as a fallback so a gateway that only implements
     * generic mail can never take e-mail sign-in offline. Both receive the same
     * body, and only one usable code exists for the challenge, so a retry
     * cannot mint two different codes.
     */
    const gatewayUrl =
      (process.env.ARCHIVE_GATEWAY_URL ?? "").trim() || ARCHIVE_GATEWAY_URL;
    const routes = [gatewayUrl, webAppUrl].filter(
      (url, index, all) => !!url && all.indexOf(url) === index,
    );

    let delivered = false;
    let failure: string | null = null;

    for (const route of routes) {
    let response: Response;
    try {
      response = await fetch(route, {
        method: "POST",
        // Apps Script reads the raw body; `text/plain` avoids any preflight and
        // is accepted by every deployment variant.
        headers: { "Content-Type": "text/plain;charset=utf-8" },
        body: JSON.stringify(
          gatewayMailBody({
            to: normalized,
            subject,
            html,
            text,
            purpose,
            appTag: APP_TAG,
            brandName: BRAND_NAME,
            senderSite: SENDER_SITE,
            senderEmail: SENDER_EMAIL,
            supportEmail: SUPPORT_EMAIL,
            appIcon: APP_ICON,
            theme: APP_THEME,
            otp: challenge.code,
            expiresMinutes: Math.max(
              1,
              Math.round((challenge.expiresAt - Date.now()) / 60_000),
            ),
          }),
        ),
        redirect: "follow",
        signal: AbortSignal.timeout(SEND_TIMEOUT_MS),
      });
    } catch {
      failure =
        "Could not reach the OTP service. Check your connection and try again in a moment.";
      continue;
    }

    const raw = await response.text().catch(() => "");

    if (response.status === 401 || response.status === 403) {
      failure = DEPLOYMENT_BLOCKED;
      continue;
    }
    if (!response.ok) {
      failure = `The OTP service answered with HTTP ${response.status}. Try again in a moment.`;
      continue;
    }
    if (!raw.trim() || looksLikeGoogleGate(raw)) {
      failure = DEPLOYMENT_BLOCKED;
      continue;
    }

    let parsed: unknown = null;
    try {
      parsed = JSON.parse(raw);
    } catch {
      // A plain "ok" text answer is still a success; anything else is not.
      if (/^ok$/i.test(raw.trim())) parsed = { ok: true };
    }

    const reply = readReply(parsed);
    if (!reply || parsed === null) {
      failure =
        "The OTP service returned an unreadable answer. Nothing was sent — try again.";
      continue;
    }
    if (reply.ok === false || reply.success === false) {
      failure =
        reply.error ??
        reply.message ??
        "The OTP service refused the request. Try again in a moment.";
      continue;
    }
    // The live script echoes the address it mailed. A different one means the
    // code went somewhere it was not meant to, so try the other route.
    if (reply.sentTo && reply.sentTo.trim().toLowerCase() !== normalized) {
      failure =
        "The OTP service answered for a different address. Nothing was sent — try again.";
      continue;
    }

    delivered = true;
    break;
    }

    if (!delivered) {
      await discard();
      throw new ConvexError(
        failure ?? "The OTP service could not send the code. Try again in a moment.",
      );
    }

    return {
      ok: true,
      email: normalized,
      challengeId: challenge.challengeId,
      expiresAt: challenge.expiresAt,
      resendCooldownSeconds: challenge.resendCooldownSeconds,
      deploymentId: OTP_DEPLOYMENT_ID,
    };
  },
});
