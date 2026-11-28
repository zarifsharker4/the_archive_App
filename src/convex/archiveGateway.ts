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

/** Discord's hard cap on one webhook message's `content`. */
const DISCORD_CONTENT_LIMIT = 1900;
/** Embed description cap is 4096; stay under it so nothing is dropped. */
const DISCORD_EMBED_DESCRIPTION_LIMIT = 4000;
/** Attempts per webhook message before giving up (429/5xx only). */
const DISCORD_POST_ATTEMPTS = 3;

/**
 * Split a long body on a paragraph or word boundary.
 *
 * A researched answer can easily pass Discord's 2000-character ceiling, and an
 * over-long body is rejected outright with `400 Invalid Form Body` — which used
 * to read as "the bridge is dead". Cutting at a newline or space keeps every
 * word intact and lets the whole answer through as ordered messages.
 */
function chunkDiscordContent(text: string, limit = DISCORD_CONTENT_LIMIT): string[] {
  const value = text.trim();
  if (!value) return [];
  const chunks: string[] = [];
  let rest = value;
  while (rest.length > limit) {
    let cut = rest.lastIndexOf("\n", limit);
    if (cut < limit * 0.5) cut = rest.lastIndexOf(" ", limit);
    if (cut < limit * 0.5) cut = limit;
    chunks.push(rest.slice(0, cut).trimEnd());
    rest = rest.slice(cut).trimStart();
  }
  if (rest) chunks.push(rest);
  return chunks;
}

/** Wait Discord asked for, in milliseconds, from the header or the JSON body. */
function retryAfterMs(response: Response, raw: string): number {
  const header = Number(response.headers.get("retry-after") ?? "");
  let seconds = Number.isFinite(header) && header > 0 ? header : 0;
  if (!seconds) {
    try {
      const parsed = JSON.parse(raw) as { retry_after?: number };
      const value = Number(parsed?.retry_after ?? 0);
      if (Number.isFinite(value) && value > 0) seconds = value;
    } catch {
      /* not JSON */
    }
  }
  // Bounded: a reply must never hang the poller or a turn on a long cool-down.
  return Math.min(5_000, Math.max(750, seconds * 1_000));
}

/** One webhook body, with rate-limit and server-error retries. */
async function postWebhook(
  body: Record<string, unknown>,
): Promise<{ ok: boolean; message: string }> {
  let lastMessage = "Discord could not be reached from the server.";
  for (let attempt = 1; attempt <= DISCORD_POST_ATTEMPTS; attempt += 1) {
    let response: Response;
    try {
      response = await fetch(webhookUrl(), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
    } catch {
      lastMessage = "Discord could not be reached from the server.";
      if (attempt >= DISCORD_POST_ATTEMPTS) break;
      await new Promise((resolve) => setTimeout(resolve, 400 * attempt));
      continue;
    }

    if (response.status === 204 || response.ok) {
      return { ok: true, message: "Posted to Discord." };
    }

    const raw = (await response.text().catch(() => "")).slice(0, 400);
    const detail = raw.replace(/\s+/g, " ").slice(0, 200);
    const retryable = response.status === 429 || response.status >= 500;

    if (response.status === 404 || response.status === 401) {
      return {
        ok: false,
        message:
          "The vecna Discord webhook was refused. Regenerate or replace its URL.",
      };
    }

    lastMessage = `Discord rejected the message (HTTP ${response.status})${detail ? ` — ${detail}` : "."}`;
    // 429 is normal traffic, not a fault: wait what Discord asked, then resend
    // the same body instead of dropping Vecna's reply.
    if (!retryable || attempt >= DISCORD_POST_ATTEMPTS) break;
    await new Promise((resolve) =>
      setTimeout(resolve, retryAfterMs(response, raw)),
    );
  }
  return { ok: false, message: lastMessage };
}

/**
 * Post to the `vecna` channel.
 *
 * `allowed_mentions: { parse: [] }` is required: Vecna echoes Master Owner text,
 * and a message containing `@everyone` must not ping the whole server.
 *
 * Long bodies are chunked instead of sliced, embeds are clamped to Discord's
 * per-field limits, and a 429 is retried after Discord's own `retry_after` so a
 * busy channel never silently loses a researched answer.
 */
export async function sendDiscord(
  content: string,
  embeds: DiscordEmbed[] = [],
): Promise<{ ok: boolean; message: string }> {
  if (!webhookUrl()) return { ok: false, message: "No Discord webhook configured." };

  const safeEmbeds = embeds.slice(0, 4).map((embed) => ({
    ...embed,
    title: embed.title.slice(0, 256),
    description: embed.description.slice(0, DISCORD_EMBED_DESCRIPTION_LIMIT),
    ...(embed.fields
      ? {
          fields: embed.fields.slice(0, 25).map((field) => ({
            ...field,
            name: field.name.slice(0, 256),
            value: field.value.slice(0, 1024),
          })),
        }
      : {}),
    ...(embed.footer ? { footer: { text: embed.footer.text.slice(0, 2048) } } : {}),
  }));

  const pieces = chunkDiscordContent(content);
  const payloads = pieces.length > 0
    ? pieces.map((piece, index) => ({
        content: piece,
        // The embeds ride with the last piece so the channel still reads as one
        // block: text first, then Vecna's card.
        embeds: index === pieces.length - 1 ? safeEmbeds : [],
        allowed_mentions: { parse: [] },
      }))
    : [{ content: "", embeds: safeEmbeds, allowed_mentions: { parse: [] } }];

  for (const payload of payloads) {
    const result = await postWebhook(payload as Record<string, unknown>);
    if (!result.ok) return result;
  }

  return {
    ok: true,
    message: pieces.length > 1 ? `Posted to Discord in ${pieces.length} parts.` : "Posted to Discord.",
  };
}
