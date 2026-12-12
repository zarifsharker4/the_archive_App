/**
 * HAWKINS LAB — THE ARCHIVE e-mail theme.
 *
 * One renderer for every message The Archive sends: the e-mail OTP and the
 * passwordless magic link. The look is deliberately the darkest black the
 * inbox will render (`#050506`) with neon-red accents (`#ff1f3d`), a Hawkins
 * Lab header block, a neon "THE ARCHIVE" emblem, and the sender identity the
 * owner asked for:
 *
 *   • display name      Hawkins Lab-The Archive
 *   • sender site       the exact <APP_URL> that sent the message
 *   • support mailbox   thearchiveapp.hawkins@gmail.com
 *
 * Delivery rules kept here on purpose:
 *   • Table-based layout with inline styles only. Gmail, Outlook and Apple Mail
 *     strip <style> blocks and ignore flex/grid.
 *   • No images, no web fonts, no tracking pixels. The emblem is drawn with
 *     borders and letterforms, so nothing can be blocked and the message
 *     renders identically offline.
 *   • A plain-text alternative is always produced beside the HTML.
 *   • Every interpolated value is HTML-escaped.
 *
 * The lifetime sentence is part of the theme, not of a caller: both the OTP
 * and the magic link are valid for fifteen minutes, and the mail says so.
 */

/** Display name shown in the header and the from-name of the message. */
export const ARCHIVE_DISPLAY_NAME = "Hawkins Lab-The Archive";

/** Sender/support mailbox, the account that owns the Apps Script gateway. */
export const ARCHIVE_SUPPORT_EMAIL = "thearchiveapp.hawkins@gmail.com";

/** Theme key the Apps Script gateway understands as the crimson palette. */
export const ARCHIVE_EMAIL_THEME = "crimson";

/** Both credentials expire after fifteen minutes. */
export const ARCHIVE_LINK_TTL_MINUTES = 15;

/** Production fallback when no site URL is configured on the deployment. */
const DEFAULT_APP_URL = "https://thearchiveapp.vercel.app";

const OBSIDIAN = "#050506";
const PANEL = "#0a0a0c";
const PANEL_RAISED = "#101014";
const BORDER = "#232328";
const NEON = "#ff1f3d";
const NEON_DEEP = "#a80d20";
const NEON_SOFT = "#ff6b7d";
const TEXT = "#f4f4f5";
const MUTED = "#a1a1aa";
const DIM = "#71717a";
const FAINT = "#4a4a52";

const MONO =
  "'SFMono-Regular', Menlo, Consolas, 'Liberation Mono', 'Courier New', monospace";
const SANS =
  "-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif";

/** HTML-escape every value that reaches the markup. */
export function escapeHtml(value: string): string {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/**
 * True when a configured origin is the Convex backend, not the web app.
 *
 * This deployment already carries `APP_SITE_URL=https://<deployment>.convex.site`
 * (Convex's own HTTP-actions host). Mailing that address would produce a
 * `/auth/magic` link on the backend, where no route exists, so a backend
 * origin is never accepted as the public app URL.
 */
function isBackendOrigin(value: string): boolean {
  try {
    const host = new URL(value).hostname.toLowerCase();
    return host.endsWith(".convex.site") || host.endsWith(".convex.cloud");
  } catch {
    return true;
  }
}

/**
 * The public origin the app is served from.
 *
 * Resolution order:
 *   1. `ARCHIVE_APP_URL` — the explicit, documented override.
 *   2. `APP_SITE_URL` / `SITE_URL`, unless they point at the Convex backend.
 *   3. The canonical frontend, `https://thearchiveapp.vercel.app`.
 *
 * The magic link is built from this same value, so the address printed in the
 * mail and the address the link opens can never disagree.
 */
export function archiveAppUrl(): string {
  const normalize = (value: string) => value.trim().replace(/\/+$/, "");

  const explicit = normalize(process.env.ARCHIVE_APP_URL ?? "");
  if (explicit && !isBackendOrigin(explicit)) return explicit;

  for (const candidate of [process.env.APP_SITE_URL, process.env.SITE_URL]) {
    const value = normalize(candidate ?? "");
    if (value && !isBackendOrigin(value)) return value;
  }
  return DEFAULT_APP_URL;
}

/** Support mailbox, overridable for a staging mailbox. */
export function archiveSupportEmail(): string {
  const configured = (
    process.env.EMAIL_SUPPORT_ADDRESS ??
    process.env.EMAIL_SENDER_ADDRESS ??
    ""
  ).trim();
  return configured || ARCHIVE_SUPPORT_EMAIL;
}

export interface HawkinsEmailInput {
  /** Subject line. Always begins with the display name. */
  subject: string;
  /** Short machine label shown under the wordmark ("email-otp"). */
  appTag: string;
  /** Big heading in the body. */
  heading: string;
  /** One explanatory paragraph. */
  intro: string;
  /** Uppercase badge above the heading. */
  badge: string;
  /** Hidden preview line shown by most inboxes. */
  preheader: string;
  /** Six-digit code, rendered large. Mutually exclusive with `link`. */
  code?: string;
  /** Call-to-action link (the passwordless sign-in button). */
  link?: { url: string; label: string };
  /** Minutes the credential stays valid; defaults to fifteen. */
  expiresMinutes?: number;
  /** Address the mail was sent to, echoed in the footer. */
  recipient?: string;
  /** "Requested from <site>" line. Defaults to the app URL. */
  requestOrigin?: string;
}

export interface HawkinsEmail {
  subject: string;
  html: string;
  text: string;
}

/**
 * Render one Hawkins Lab message.
 *
 * The emblem is a nested table inside a dark rounded tile: an outer neon ring,
 * an inner hairline, and the "THE ARCHIVE" wordmark. That is the closest a
 * mail-safe (image-free) layout gets to the app's neon-red emblem, and it
 * survives every client that strips backgrounds or images.
 */
export function renderHawkinsEmail(input: HawkinsEmailInput): HawkinsEmail {
  const appUrl = archiveAppUrl();
  const support = archiveSupportEmail();
  const brand = ARCHIVE_DISPLAY_NAME;
  const safeBrand = escapeHtml(brand);
  const safeAppUrl = escapeHtml(appUrl);
  const safeSupport = escapeHtml(support);
  const safeHeading = escapeHtml(input.heading);
  const safeIntro = escapeHtml(input.intro);
  const safeBadge = escapeHtml(input.badge);
  const safeTag = escapeHtml(input.appTag);
  const safeRecipient = escapeHtml(input.recipient ?? "");
  const safeOrigin = escapeHtml(input.requestOrigin ?? appUrl);
  const minutes = Math.max(
    1,
    Math.round(input.expiresMinutes ?? ARCHIVE_LINK_TTL_MINUTES),
  );
  const subject = `${brand} · ${input.subject}`;

  const code = input.code ? String(input.code) : "";
  const safeCode = escapeHtml(code);
  const spacedCode = code.split("").join(" ");
  const linkUrl = input.link?.url ?? "";
  const safeLink = escapeHtml(linkUrl);
  const safeLinkLabel = escapeHtml(input.link?.label ?? "Sign in");

  const emblem = `
    <table role="presentation" cellpadding="0" cellspacing="0" border="0" style="border-collapse:collapse;">
      <tr>
        <td width="52" height="52" align="center" valign="middle" style="width:52px;height:52px;background-color:${PANEL_RAISED};border:2px solid ${NEON};border-radius:12px;">
          <table role="presentation" cellpadding="0" cellspacing="0" border="0" style="border-collapse:collapse;">
            <tr>
              <td align="center" style="padding:3px 5px;border:1px solid ${NEON_DEEP};border-radius:6px;font-family:${MONO};font-size:15px;line-height:17px;font-weight:700;letter-spacing:2px;color:${NEON};">TA</td>
            </tr>
          </table>
        </td>
      </tr>
    </table>`;

  const credentialBlock = code
    ? `
            <tr>
              <td style="padding:20px 24px 0 24px;">
                <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="border-collapse:separate;">
                  <tr>
                    <td align="center" bgcolor="${PANEL_RAISED}" style="background-color:${PANEL_RAISED};border:2px solid ${NEON};border-radius:14px;padding:24px 12px;">
                      <p style="margin:0 0 6px 0;font-family:${MONO};font-size:9px;line-height:14px;letter-spacing:4px;text-transform:uppercase;color:${DIM};">access code</p>
                      <div style="font-family:${MONO};font-size:34px;line-height:42px;font-weight:700;letter-spacing:12px;color:#ffffff;text-align:center;mso-line-height-rule:exactly;">${safeCode}</div>
                    </td>
                  </tr>
                </table>
              </td>
            </tr>
            <tr>
              <td align="center" style="padding:12px 24px 0 24px;">
                <p style="margin:0;font-family:${MONO};font-size:11px;line-height:18px;letter-spacing:1px;color:${MUTED};text-align:center;">expires in <span style="color:${NEON};font-weight:700;">${minutes} minutes</span> · single use</p>
              </td>
            </tr>`
    : "";

  const linkBlock = safeLink
    ? `
            <tr>
              <td align="center" style="padding:24px 24px 0 24px;">
                <table role="presentation" cellpadding="0" cellspacing="0" border="0" style="border-collapse:separate;">
                  <tr>
                    <td align="center" bgcolor="${NEON}" style="background-color:${NEON};border:1px solid ${NEON};border-radius:12px;">
                      <a href="${safeLink}" style="display:inline-block;padding:15px 30px;font-family:${SANS};font-size:15px;line-height:18px;font-weight:700;color:#ffffff;text-decoration:none;">${safeLinkLabel}</a>
                    </td>
                  </tr>
                </table>
              </td>
            </tr>
            <tr>
              <td style="padding:18px 24px 0 24px;">
                <p style="margin:0;font-family:${MONO};font-size:10px;line-height:17px;letter-spacing:1px;color:${DIM};">If the button does not open, paste this address into your browser:</p>
                <p style="margin:6px 0 0 0;font-family:${MONO};font-size:10px;line-height:17px;color:${NEON_SOFT};word-break:break-all;">${safeLink}</p>
              </td>
            </tr>
            <tr>
              <td align="center" style="padding:12px 24px 0 24px;">
                <p style="margin:0;font-family:${MONO};font-size:11px;line-height:18px;letter-spacing:1px;color:${MUTED};text-align:center;">expires in <span style="color:${NEON};font-weight:700;">${minutes} minutes</span> · single use</p>
              </td>
            </tr>`
    : "";

  const html = `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <meta name="color-scheme" content="dark" />
    <meta name="supported-color-schemes" content="dark" />
    <title>${safeBrand}</title>
  </head>
  <body style="margin:0;padding:0;background-color:${OBSIDIAN};">
    <div style="display:none;max-height:0;overflow:hidden;opacity:0;color:transparent;">${escapeHtml(input.preheader)}</div>
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="${OBSIDIAN}" style="background-color:${OBSIDIAN};margin:0;padding:0;">
      <tr>
        <td align="center" style="padding:28px 12px 30px 12px;">
          <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:560px;width:100%;background-color:${PANEL};border:1px solid ${BORDER};border-radius:16px;">
            <tr>
              <td style="height:3px;background-color:${NEON};line-height:3px;font-size:0;">&nbsp;</td>
            </tr>

            <!-- Hawkins Lab header: emblem + wordmark + site identity -->
            <tr>
              <td style="padding:24px 24px 0 24px;">
                <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">
                  <tr>
                    <td width="52" valign="middle" style="width:52px;">${emblem}</td>
                    <td valign="middle" style="padding-left:12px;">
                      <p style="margin:0;font-family:${MONO};font-size:9px;line-height:14px;letter-spacing:3px;text-transform:uppercase;color:${NEON};">Hawkins National Laboratory</p>
                      <p style="margin:3px 0 0 0;font-family:${MONO};font-size:15px;line-height:20px;font-weight:700;letter-spacing:3px;text-transform:uppercase;color:${TEXT};">The Archive</p>
                      <p style="margin:3px 0 0 0;font-family:${MONO};font-size:9px;line-height:14px;letter-spacing:2px;text-transform:uppercase;color:${DIM};">${safeTag}</p>
                    </td>
                  </tr>
                </table>
              </td>
            </tr>

            <tr>
              <td style="padding:18px 24px 0 24px;">
                <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="border-top:1px solid ${BORDER};border-bottom:1px solid ${BORDER};">
                  <tr>
                    <td style="padding:9px 0;font-family:${MONO};font-size:9px;line-height:15px;letter-spacing:1px;text-transform:uppercase;color:${DIM};">
                      sent from <span style="color:${MUTED};">${safeOrigin}</span><br />
                      support <span style="color:${MUTED};">${safeSupport}</span>
                    </td>
                  </tr>
                </table>
              </td>
            </tr>

            <tr>
              <td style="padding:20px 24px 0 24px;">
                <table role="presentation" cellpadding="0" cellspacing="0" border="0">
                  <tr>
                    <td bgcolor="${PANEL_RAISED}" style="background-color:${PANEL_RAISED};border:1px solid ${NEON_DEEP};border-radius:999px;padding:6px 12px;font-family:${MONO};font-size:9px;line-height:13px;letter-spacing:2px;text-transform:uppercase;color:${NEON_SOFT};">${safeBadge}</td>
                  </tr>
                </table>
              </td>
            </tr>

            <tr>
              <td style="padding:16px 24px 0 24px;">
                <h1 style="margin:0;font-family:${SANS};font-size:23px;line-height:31px;font-weight:800;letter-spacing:-0.3px;color:${TEXT};">${safeHeading}</h1>
                <p style="margin:11px 0 0 0;font-family:${SANS};font-size:14px;line-height:22px;color:${MUTED};">${safeIntro}</p>
              </td>
            </tr>

            ${credentialBlock}
            ${linkBlock}

            <tr>
              <td style="padding:22px 24px 0 24px;">
                <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">
                  <tr>
                    <td style="border-top:1px solid ${BORDER};padding-top:14px;">
                      <p style="margin:0;font-family:${SANS};font-size:12px;line-height:20px;color:${DIM};">
                        If you did not request this from your e-mail or account, you can safely ignore this message. Nothing was opened, nobody is signed in, and the ${code ? "code" : "link"} stops working on its own after ${minutes} minutes. Hawkins Lab-The Archive will never ask you to share ${code ? "a code" : "a sign-in link"} with anyone.
                      </p>
                    </td>
                  </tr>
                </table>
              </td>
            </tr>

            <tr>
              <td style="padding:18px 24px 0 24px;">
                <p style="margin:0;font-family:${MONO};font-size:10px;line-height:17px;letter-spacing:0.5px;color:${DIM};">${safeBrand}</p>
                <p style="margin:2px 0 0 0;font-family:${MONO};font-size:10px;line-height:17px;color:${FAINT};word-break:break-all;">${safeAppUrl}</p>
                <p style="margin:1px 0 0 0;font-family:${MONO};font-size:10px;line-height:17px;color:${FAINT};word-break:break-all;">${safeSupport}</p>
                ${safeRecipient ? `<p style="margin:2px 0 0 0;font-family:${MONO};font-size:10px;line-height:17px;color:${FAINT};word-break:break-all;">sent to ${safeRecipient}</p>` : ""}
              </td>
            </tr>

            <tr>
              <td style="padding:18px 24px 24px 24px;">
                <p style="margin:0;font-family:${MONO};font-size:8px;line-height:13px;letter-spacing:2px;text-transform:uppercase;color:#33333a;">automated transmission · hawkins lab · department of energy</p>
              </td>
            </tr>
          </table>

          <p style="margin:12px 0 0 0;font-family:${MONO};font-size:8px;line-height:13px;letter-spacing:2px;text-transform:uppercase;color:${FAINT};">
            classified · ${safeBrand}
          </p>
        </td>
      </tr>
    </table>
  </body>
</html>`;

  const text = [
    "HAWKINS LAB — THE ARCHIVE",
    "=========================",
    input.badge.toUpperCase(),
    "",
    input.heading,
    "",
    input.intro,
    "",
    ...(code
      ? [`ACCESS CODE: ${spacedCode}`, `(no spaces: ${code})`, ""]
      : []),
    ...(linkUrl ? [`SIGN IN: ${linkUrl}`, ""] : []),
    `This ${code ? "code" : "link"} expires in ${minutes} minutes and can be used once.`,
    "",
    "If you did not request this from your e-mail or account, you can safely",
    "ignore this message. Nobody is signed in, and it expires on its own.",
    "Hawkins Lab-The Archive will never ask you to share it with anyone.",
    "",
    `Display name: ${brand}`,
    `Sender site: ${appUrl}`,
    `Support: ${support}`,
    ...(input.recipient ? [`Sent to: ${input.recipient}`] : []),
  ].join("\n");

  return { subject, html, text };
}
