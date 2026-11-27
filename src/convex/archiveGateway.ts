/**
 * THE ARCHIVE GATEWAY — one server-side door to the two external services the
 * operational side of the app uses:
 *
 *   • the Google Apps Script web app that sends e-mail (magic links, notices);
 *   • the `vecna` Discord channel webhook that mirrors Vecna's activity.
 *
 * Both URLs are committed here because they are deployment addresses, not
 * secrets. Anything that *authenticates* to them (the Apps Script `apiKey`, an
 * OTP secret) is read from the Convex deployment environment and never returned
 * to a browser. Every helper below is server-only: only Convex actions import
 * this module.
 *
 * Failures are normalised into one sentence a person can read, and neither the
 * URL nor any header value is included in the error text.
 */

import {
  ARCHIVE_DISPLAY_NAME,
  ARCHIVE_EMAIL_THEME,
  archiveAppUrl,
  archiveSupportEmail,
} from "./emailTheme";

/** The Archive's Apps Script gateway (the deployment ID supplied by the owner). */
export const ARCHIVE_GATEWAY_URL =
  "https://script.google.com/macros/s/AKfycbxeldXpKfk3UOPTw1sorPLVxMfxuXojhMsyU06wmooai-D1jph4RJ-ASOB7AZlQtf1mGw/exec";

/** Deployment id, kept separately so a health check can name it. */
export const ARCHIVE_GATEWAY_DEPLOYMENT_ID =
  "AKfycbxeldXpKfk3UOPTw1sorPLVxMfxuXojhMsyU06wmooai-D1jph4RJ-ASOB7AZlQtf1mGw";

/** The Vecna Discord channel webhook. */
export const VECNA_DISCORD_WEBHOOK_URL =
  "https://discord.com/api/webhooks/1575800896267362486/pdSaZ4KUhASJAYyLdoHT_44yBkyfFwi6Q34v40jzXlHs_JcCmTXvZnizKhcMh5BmEwUg";

const TIMEOUT_MS = 20_000;

function gatewayUrl(): string {
  const override = (process.env.ARCHIVE_GATEWAY_URL ?? "").trim();
  return override || ARCHIVE_GATEWAY_URL;
}

function webhookUrl(): string {
  const override = (process.env.VECNA_DISCORD_WEBHOOK ?? "").trim();
  return override || VECNA_DISCORD_WEBHOOK_URL;
}

export interface GatewayMailPayload {
  to: string;
  subject: string;
  html: string;
  text: string;
  /** Short machine label the script may use for analytics ("magic-link"). */
  appTag?: string;
  brandName?: string;
  senderSite?: string;
  senderEmail?: string;
  supportEmail?: string;
  /** Theme key the script falls back to when it renders its own template. */
  theme?: string;
  /** Optional pre-rendered link the script can place in its own template. */
  link?: string;
  /** One-time code, for scripts that build the code block themselves. */
  otp?: string;
  /** Lifetime the script echoes back and prints in its fallback template. */
  expiresMinutes?: number;
  /** Human sentence for the badge ("Sign in through email OTP"). */
  purpose?: string;
  /** App icon URL for scripts that render their own header. */
  appIcon?: string;
}

/**
 * The exact POST body the verified gateway accepts.
 *
 * The live deployment (`DM_PERSONAL_GATEWAY`) routes on `action` and — verified
 * against it directly — uses `htmlBody` and `textBody` for a caller-supplied
 * template, reporting `usedCustomTemplate: true` only for those two fields.
 * `html`/`text` are also sent so the generic Apps Script service and the
 * dedicated OTP sender keep working unchanged; extra keys are ignored.
 */
export function gatewayMailBody(
  payload: GatewayMailPayload,
): Record<string, unknown> {
  const to = payload.to;
  const senderSite = payload.senderSite ?? archiveAppUrl();
  const support = archiveSupportEmail();
  return {
    // Verified deployment contract.
    action: "send_email",
    apiKey: process.env.EMAIL_API_KEY ?? process.env.OTP_API_KEY ?? "",
    to,
    email: to,
    subject: payload.subject,
    htmlBody: payload.html,
    textBody: payload.text,
    // Generic Apps Script contract (html/text are mailed verbatim there).
    html: payload.html,
    text: payload.text,
    purpose: payload.purpose ?? payload.appTag ?? "magic-link",
    appTag: payload.appTag ?? "magic-link",
    brandName: payload.brandName ?? ARCHIVE_DISPLAY_NAME,
    senderSite,
    appUrl: senderSite,
    senderEmail: payload.senderEmail ?? support,
    supportEmail: payload.supportEmail ?? support,
    theme: payload.theme ?? ARCHIVE_EMAIL_THEME,
    ...(payload.appIcon ? { appIcon: payload.appIcon } : {}),
    // MailApp's display name where a deployment honours it.
    name: ARCHIVE_DISPLAY_NAME,
    fromName: ARCHIVE_DISPLAY_NAME,
    replyTo: payload.supportEmail ?? support,
    ...(payload.otp ? { otp: payload.otp } : {}),
    ...(payload.expiresMinutes ? { expiresMinutes: payload.expiresMinutes } : {}),
    ...(payload.link ? { link: payload.link, magicLink: payload.link } : {}),
  };
}

/**
 * Send one e-mail through the Apps Script gateway.
 *
 * Apps Script answers `/exec` with a 302 to `script.googleusercontent.com`;
 * `fetch` follows that redirect automatically, which is exactly why delivery
 * runs server-side here instead of in a browser.
 */
export async function sendGatewayMail(
  payload: GatewayMailPayload,
): Promise<{ ok: boolean; message: string }> {
  const body = gatewayMailBody(payload);

  let response: Response;
  try {
    response = await fetch(gatewayUrl(), {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify(body),
      redirect: "follow",
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch {
    return {
      ok: false,
      message:
        "The Archive's mail gateway could not be reached. Try again in a moment.",
    };
  }

  const raw = (await response.text().catch(() => "")).slice(0, 4000);
  let parsed: Record<string, unknown> | null = null;
  try {
    parsed = JSON.parse(raw) as Record<string, unknown>;
  } catch {
    parsed = null;
  }

  // The verified gateway answers `{ ok: false, error }` with HTTP 200, so a
  // successful HTTP status alone is not proof of delivery.
  if (parsed?.ok === false || parsed?.success === false) {
    const detail =
      typeof parsed?.error === "string"
        ? parsed.error
        : typeof parsed?.message === "string"
          ? parsed.message
          : "";
    return {
      ok: false,
      message: detail
        ? `The mail gateway refused the message: ${detail}`
        : "The mail gateway refused the message. Check that the Apps Script web app is deployed with “Execute as: Me” and “Who has access: Anyone”, then try again.",
    };
  }
  if (!response.ok && parsed === null) {
    return {
      ok: false,
      message: `The mail gateway answered with HTTP ${response.status}. Try again in a moment.`,
    };
  }

  // Never report success for a different recipient: the verified gateway
  // echoes the address it actually mailed inside `data.sentTo`.
  const data = (parsed?.data ?? null) as Record<string, unknown> | null;
  const sentTo =
    (typeof parsed?.sentTo === "string" && parsed.sentTo) ||
    (data && typeof data.sentTo === "string" ? data.sentTo : "") ||
    "";
  if (sentTo && sentTo.trim().toLowerCase() !== payload.to.trim().toLowerCase()) {
    return {
      ok: false,
      message:
        "The mail gateway answered for a different address. Nothing was delivered to this one — try again.",
    };
  }

  return { ok: true, message: "Message sent." };
}

/** A single Discord embed, deliberately plain so it renders on mobile. */
export interface DiscordEmbed {
  title: string;
  description: string;
  color?: number;
  fields?: Array<{ name: string; value: string; inline?: boolean }>;
  footer?: { text: string };
  timestamp?: string;
}

/**
 * Post to the `vecna` channel.
 *
 * `allowed_mentions: { parse: [] }` is required: Vecna echoes Master Owner text,
 * and a message containing `@everyone` must not ping the whole server.
 */
export async function sendDiscord(
  content: string,
  embeds: DiscordEmbed[] = [],
): Promise<{ ok: boolean; message: string }> {
  if (!webhookUrl()) return { ok: false, message: "No Discord webhook configured." };
  try {
    const response = await fetch(webhookUrl(), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        content: content.slice(0, 1900),
        embeds: embeds.slice(0, 4),
        allowed_mentions: { parse: [] },
      }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (response.status === 204 || response.ok) {
      return { ok: true, message: "Posted to Discord." };
    }
    const detail = (await response.text().catch(() => "")).slice(0, 200);
    return {
      ok: false,
      message:
        response.status === 404 || response.status === 401
          ? "The vecna Discord webhook was refused. Regenerate or replace its URL."
          : `Discord rejected the message (HTTP ${response.status})${detail ? "" : "."}`,
    };
  } catch {
    return {
      ok: false,
      message: "Discord could not be reached from the server.",
    };
  }
}
