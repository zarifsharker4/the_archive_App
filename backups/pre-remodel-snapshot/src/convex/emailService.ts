"use node";

import { getAuthUserId } from "@convex-dev/auth/server";
import { ConvexError, v } from "convex/values";
import { api } from "./_generated/api";
import { action } from "./_generated/server";
import { ApiHandlerError, requestJson, resolveApiKey } from "./apiHandler";
import { isOwnerTag } from "./util";

/**
 * GENERIC APP-DRIVEN E-MAIL SERVICE
 * =================================
 *
 * One server action that any part of The Archive can use to send mail through
 * the dedicated Google account's Apps Script web app. The app supplies the
 * content and presentation; the script has no hardcoded template lock-in.
 *
 * The override URL and key live on the Convex deployment:
 *   • `OTP_WEB_APP_URL`  — Apps Script `/exec` URL (falls back to the committed
 *                          deployment in `apiHandler.ts`);
 *   • `EMAIL_API_KEY`     — optional shared secret (`OTP_API_KEY` is also read,
 *                          so a single script property covers OTP and general
 *                          mail).
 *
 * Access: only the Dungeon Master can send arbitrary mail from this action.
 * The email OTP flow does not go through this gate — it calls the mailer from
 * `emailOtpSend.ts` with a code it generated and stored itself, so an
 * unprivileged caller can never use this endpoint as an open relay.
 *
 * Payload accepted by the Apps Script `generic-mail-service.gs`:
 *   { to, subject, html, text, senderSite, senderEmail, supportEmail, otp,
 *     expiresMinutes, theme, appIcon, appTag, apiKey }
 */

const EMAIL_RE = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;

const DEFAULT_SENDER_SITE =
  (process.env.APP_SITE_URL ?? "https://thearchiveapp.vercel.app").trim();

const DEFAULT_SENDER_EMAIL = (
  process.env.EMAIL_SENDER_ADDRESS ?? "thearchiveapp.hawkins@gmail.com"
).trim();

const DEFAULT_SUPPORT_EMAIL = (
  process.env.EMAIL_SUPPORT_ADDRESS ?? DEFAULT_SENDER_EMAIL
).trim();

const DEFAULT_ICON = "/the-archive-logo.svg";
const DEFAULT_BRAND = "The Archive";

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/**
 * Minimal shell used only when a caller did not supply `html`.
 *
 * It is deliberately table-based and inline-styled (Gmail/Outlook strip
 * <style> blocks), and it renders the sender site, sender address, support
 * address, app icon, theme accent, and an OTP block when a code is present.
 * Callers that already render their own HTML keep full control of the body.
 */
export function renderEmailShell(input: {
  title: string;
  body: string;
  appIcon?: string;
  senderSite: string;
  senderEmail: string;
  supportEmail: string;
  accent?: string;
  otp?: string;
  expiresMinutes?: number;
  appTag?: string;
}): string {
  const accent = /^#[0-9a-fA-F]{3,8}$/.test(input.accent ?? "")
    ? (input.accent as string)
    : "#ef4444";
  const icon = input.appIcon?.trim();
  const iconMarkup = icon
    ? /^(https?:)?\/\//.test(icon) || icon.startsWith("/")
      ? `<img src="${escapeHtml(icon)}" alt="" width="36" height="36" style="display:block;border:0;border-radius:10px;" />`
      : `<span style="font-family:'SFMono-Regular',Menlo,Consolas,monospace;font-size:20px;line-height:36px;color:#ffffff;">${escapeHtml(icon.slice(0, 4))}</span>`
    : "";
  const otpBlock = input.otp
    ? `<tr><td align="center" style="padding:18px 24px 0 24px;">
         <div style="background:#111116;border:1px solid ${accent};border-radius:14px;padding:20px 10px;font-family:'SFMono-Regular',Menlo,Consolas,monospace;font-size:32px;font-weight:700;letter-spacing:10px;color:#ffffff;">
           ${escapeHtml(input.otp)}
         </div>
         <p style="margin:10px 0 0 0;font-family:'SFMono-Regular',Menlo,Consolas,monospace;font-size:11px;color:#a1a1aa;">
           expires in ${Math.max(1, Math.round(input.expiresMinutes ?? 10))} minutes · single use
         </p>
       </td></tr>`
    : "";

  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8" /><meta name="viewport" content="width=device-width, initial-scale=1" /><meta name="color-scheme" content="dark" /></head>
<body style="margin:0;padding:0;background-color:#070709;">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background-color:#070709;">
    <tr><td align="center" style="padding:28px 14px;">
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:560px;width:100%;background-color:#101014;border:1px solid #26262c;border-radius:16px;overflow:hidden;">
        <tr><td style="height:3px;background-color:${accent};line-height:3px;font-size:0;">&nbsp;</td></tr>
        <tr><td style="padding:24px 24px 0 24px;">
          <table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr>
            <td style="width:44px;height:44px;vertical-align:middle;">${iconMarkup}</td>
            <td style="padding-left:10px;">
              <p style="margin:0;font-family:'SFMono-Regular',Menlo,Consolas,monospace;font-size:13px;letter-spacing:5px;text-transform:uppercase;color:#f4f4f5;font-weight:700;">${escapeHtml(DEFAULT_BRAND)}</p>
              <p style="margin:4px 0 0 0;font-family:'SFMono-Regular',Menlo,Consolas,monospace;font-size:10px;letter-spacing:2px;text-transform:uppercase;color:#71717a;">${escapeHtml(input.appTag ?? "notification")}</p>
            </td>
          </tr></table>
        </td></tr>
        <tr><td style="padding:20px 24px 0 24px;">
          <h1 style="margin:0;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;font-size:20px;line-height:28px;color:#f4f4f5;">${escapeHtml(input.title)}</h1>
        </td></tr>
        ${otpBlock}
        <tr><td style="padding:16px 24px 0 24px;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;font-size:14px;line-height:22px;color:#a1a1aa;">
          ${input.body}
        </td></tr>
        <tr><td style="padding:22px 24px 0 24px;">
          <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr><td style="border-top:1px solid #26262c;padding-top:14px;font-family:'SFMono-Regular',Menlo,Consolas,monospace;font-size:10px;line-height:17px;color:#71717a;word-break:break-all;">
            <p style="margin:0;">Sent by ${escapeHtml(input.senderEmail)}</p>
            <p style="margin:3px 0 0 0;">Site: ${escapeHtml(input.senderSite)}</p>
            <p style="margin:3px 0 0 0;">Support: ${escapeHtml(input.supportEmail)}</p>
          </td></tr></table>
        </td></tr>
        <tr><td style="padding:18px 24px 24px 24px;font-family:'SFMono-Regular',Menlo,Consolas,monospace;font-size:9px;letter-spacing:2px;text-transform:uppercase;color:#4a4a52;">
          ${escapeHtml(DEFAULT_BRAND)} · automated message
        </td></tr>
      </table>
    </td></tr>
  </table>
</body></html>`;
}

function themedText(input: {
  title: string;
  body: string;
  senderSite: string;
  senderEmail: string;
  supportEmail: string;
  otp?: string;
  expiresMinutes?: number;
}): string {
  return [
    DEFAULT_BRAND,
    "----------",
    input.title,
    "",
    input.body.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim(),
    input.otp ? "" : null,
    input.otp ? `Your code: ${input.otp}` : null,
    input.otp
      ? `This code expires in ${Math.max(1, Math.round(input.expiresMinutes ?? 10))} minutes and can be used once.`
      : null,
    "",
    `Sent by ${input.senderEmail}`,
    `Site: ${input.senderSite}`,
    `Support: ${input.supportEmail}`,
  ]
    .filter((line) => line !== null)
    .join("\n");
}

/**
 * Send one e-mail. Dungeon Master only.
 *
 * Presentation is fully app-driven: pass `html`/`text` to control the body
 * verbatim, or a `title` + `body` to use the built-in themed shell.
 */
export const sendMail = action({
  args: {
    to: v.string(),
    subject: v.optional(v.string()),
    html: v.optional(v.string()),
    text: v.optional(v.string()),
    title: v.optional(v.string()),
    body: v.optional(v.string()),
    senderSite: v.optional(v.string()),
    senderEmail: v.optional(v.string()),
    supportEmail: v.optional(v.string()),
    appIcon: v.optional(v.string()),
    appTag: v.optional(v.string()),
    theme: v.optional(v.string()),
    otp: v.optional(v.string()),
    expiresMinutes: v.optional(v.number()),
  },
  handler: async (
    ctx,
    args,
  ): Promise<{ ok: true; sentTo: string; subject: string }> => {
    const userId = await getAuthUserId(ctx);
    if (!userId) throw new ConvexError("Sign in to send mail.");
    // Actions have no direct db handle; read the live session row through the
    // existing authenticated query so the owner check is the same one every
    // other Master surface uses.
    const user = await ctx.runQuery(api.users.currentUser, {});
    if (!user || !isOwnerTag(user.tag)) {
      throw new ConvexError("Only the Dungeon Master can send mail from this service.");
    }

    const to = args.to.trim().toLowerCase();
    if (!EMAIL_RE.test(to)) {
      throw new ConvexError("Enter a valid recipient e-mail address.");
    }

    const senderSite = (args.senderSite ?? DEFAULT_SENDER_SITE).trim();
    const senderEmail = (args.senderEmail ?? DEFAULT_SENDER_EMAIL).trim();
    const supportEmail = (args.supportEmail ?? DEFAULT_SUPPORT_EMAIL).trim();
    const appIcon = (args.appIcon ?? DEFAULT_ICON).trim();
    const appTag = (args.appTag ?? "notification").trim().slice(0, 32);
    const themeAccent = (args.theme ?? "").trim();
    const expiresMinutes = Math.max(1, Math.round(args.expiresMinutes ?? 10));
    const otp = (args.otp ?? "").trim();

    const title = (args.title ?? "New message from The Archive").trim();
    const bodyHtml = (args.body ?? "").trim();
    const subject =
      (args.subject ?? "").trim() ||
      `${DEFAULT_BRAND} · ${otp ? `${otp} is your verification code` : title}`;

    const html =
      (args.html ?? "").trim() ||
      renderEmailShell({
        title,
        body: bodyHtml || "This is an automated notification from The Archive.",
        appIcon,
        senderSite,
        senderEmail,
        supportEmail,
        accent: themeAccent,
        otp: otp || undefined,
        expiresMinutes,
        appTag,
      });

    const text =
      (args.text ?? "").trim() ||
      themedText({
        title,
        body: bodyHtml || "This is an automated notification from The Archive.",
        senderSite,
        senderEmail,
        supportEmail,
        otp: otp || undefined,
        expiresMinutes,
      });

    const apiKey =
      resolveApiKey(undefined, ["EMAIL_API_KEY", "OTP_API_KEY"]) ?? "";

    try {
      const result = await requestJson<{
        ok?: boolean;
        sentTo?: string;
        error?: string;
        message?: string;
      }>({
        service: "appsScriptMail",
        body: {
          apiKey,
          to,
          email: to,
          subject,
          html,
          text,
          senderSite,
          senderEmail,
          supportEmail,
          appIcon,
          appTag,
          theme: themeAccent,
          otp: otp || undefined,
          expiresMinutes,
          brandName: DEFAULT_BRAND,
        },
        timeoutMs: 20_000,
        retries: 1,
        noRetryStatuses: [400, 401, 403, 402, 422],
      });

      const reply = result.data;
      if (!reply || reply.ok === false) {
        throw new ConvexError(
          reply?.error ?? reply?.message ?? "The mail service refused the message.",
        );
      }
      if (reply.sentTo && reply.sentTo.trim().toLowerCase() !== to) {
        throw new ConvexError(
          "The mail service answered for a different address. Nothing was sent.",
        );
      }
      return { ok: true, sentTo: to, subject };
    } catch (error) {
      if (error instanceof ConvexError) throw error;
      if (error instanceof ApiHandlerError) {
        throw new ConvexError(error.message);
      }
      throw new ConvexError("The mail service could not be reached. Try again in a moment.");
    }
  },
});
