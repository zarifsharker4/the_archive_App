/**
 * The Archive's e-mail OTP template — dark retro, renderable everywhere.
 *
 * The Apps Script sender mails exactly this markup: obsidian surfaces
 * (`#070709` / `#101014` / `#111116`), a crimson accent rule and badge
 * (`#ef4444` / `#dc2626` / `#ff3b3b`), a monospace code block with wide letter
 * spacing, the expiry window in minutes and one security sentence.
 *
 * Why the markup is built here rather than only inside the Apps Script file:
 *   1. the sender receives `html` + `text` in its POST body, so what the inbox
 *      shows is decided by this repo, not by a script that can drift from it;
 *   2. the same renderer is used for local previews and for the reference
 *      `scripts/apps-script/archive-otp-sender.gs`, which falls back to its own
 *      copy of this template when a caller does not supply one.
 *
 * Rules kept here on purpose:
 *   • Table-based layout and inline styles only — Gmail, Outlook and Apple Mail
 *     all strip <style> blocks and flex/grid.
 *   • No images, no web fonts, no tracking pixels: nothing to be blocked, and
 *     the mail renders offline.
 *   • A plain-text body is always produced beside the HTML.
 */

export type ArchiveOtpEmailInput = {
  /** The six-digit code. Rendered exactly as given. */
  code: string;
  /** Address the mail is going to, echoed in the footer. */
  email: string;
  /** Badge text, e.g. "Verify your account through email OTP". */
  purpose: string;
  /** Minutes the code stays valid. */
  expiresMinutes: number;
  /** Brand wordmark; defaults to the Archive. */
  brandName?: string;
};

export type ArchiveOtpEmail = {
  subject: string;
  html: string;
  text: string;
};

const OBSIDIAN = "#070709";
const SURFACE = "#101014";
const SURFACE_RAISED = "#111116";
const BORDER_SOFT = "#26262c";
const ACCENT = "#ef4444";
const ACCENT_DEEP = "#dc2626";
const ACCENT_BRIGHT = "#ff3b3b";
const TEXT = "#f4f4f5";
const TEXT_MUTED = "#a1a1aa";
const TEXT_DIM = "#71717a";

const MONO =
  "'SFMono-Regular', Menlo, Consolas, 'Liberation Mono', 'Courier New', monospace";
const SANS =
  "-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif";

/** HTML-escape untrusted interpolation (the address, the badge copy). */
function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/**
 * Render the dark-retro OTP mail.
 *
 * Both halves of the message are returned together so a caller can never send
 * the HTML without its plain-text fallback.
 */
export function renderArchiveOtpEmail({
  code,
  email,
  purpose,
  expiresMinutes,
  brandName = "THE ARCHIVE",
}: ArchiveOtpEmailInput): ArchiveOtpEmail {
  const brand = (brandName || "THE ARCHIVE").trim().toUpperCase();
  const safeBrand = escapeHtml(brand);
  const safeEmail = escapeHtml(email);
  const safePurpose = escapeHtml(purpose);
  const safeCode = escapeHtml(code);
  const minutes = Math.max(1, Math.round(expiresMinutes));

  const subject = `${brand} · ${code} is your verification code`;

  // The code is spaced for fast reading, and repeated as a copy-friendly
  // string in the plain-text part.
  const spacedCode = code.split("").join(" ");

  const text = [
    brand,
    "—".repeat(Math.min(brand.length, 40)),
    "",
    purpose,
    "",
    `Your code: ${spacedCode}`,
    `(same code, no spaces: ${code})`,
    "",
    `This code expires in ${minutes} minutes and can be used once.`,
    "",
    "If you did not request this code, ignore this e-mail. Nobody can sign in",
    "without it, and no one from The Archive will ever ask you for it.",
    "",
    `Sent to ${email}`,
  ].join("\n");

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
    <div style="display:none;max-height:0;overflow:hidden;opacity:0;color:transparent;">
      ${safeCode} is your ${safeBrand} verification code — valid for ${minutes} minutes.
    </div>
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background-color:${OBSIDIAN};margin:0;padding:0;">
      <tr>
        <td align="center" style="padding:28px 14px;">
          <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:560px;width:100%;background-color:${SURFACE};border:1px solid ${BORDER_SOFT};border-radius:16px;overflow:hidden;">
            <tr>
              <td style="height:3px;background-color:${ACCENT};line-height:3px;font-size:0;">&nbsp;</td>
            </tr>
            <tr>
              <td style="padding:26px 24px 0 24px;">
                <p style="margin:0;font-family:${MONO};font-size:13px;letter-spacing:7px;text-transform:uppercase;color:${TEXT};font-weight:700;">
                  ${safeBrand}
                </p>
                <p style="margin:8px 0 0 0;font-family:${MONO};font-size:10px;letter-spacing:3px;text-transform:uppercase;color:${TEXT_DIM};">
                  secure access · one-time code
                </p>
              </td>
            </tr>
            <tr>
              <td style="padding:18px 24px 0 24px;">
                <span style="display:inline-block;padding:6px 12px;border:1px solid ${ACCENT_DEEP};border-radius:999px;background-color:${SURFACE_RAISED};font-family:${MONO};font-size:10px;line-height:14px;letter-spacing:2px;text-transform:uppercase;color:${ACCENT_BRIGHT};">
                  ${safePurpose}
                </span>
              </td>
            </tr>
            <tr>
              <td style="padding:22px 24px 0 24px;">
                <p style="margin:0;font-family:${SANS};font-size:15px;line-height:24px;color:${TEXT_MUTED};">
                  Enter this code on the sign-in screen to continue.
                </p>
              </td>
            </tr>
            <tr>
              <td style="padding:18px 24px 0 24px;">
                <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">
                  <tr>
                    <td align="center" style="background-color:${SURFACE_RAISED};border:1px solid ${ACCENT};border-radius:14px;padding:22px 10px;">
                      <div style="font-family:${MONO};font-size:34px;line-height:40px;font-weight:700;letter-spacing:11px;color:#ffffff;text-align:center;mso-line-height-rule:exactly;">
                        ${safeCode}
                      </div>
                    </td>
                  </tr>
                </table>
              </td>
            </tr>
            <tr>
              <td style="padding:14px 24px 0 24px;">
                <p style="margin:0;font-family:${MONO};font-size:12px;line-height:18px;letter-spacing:1px;color:${TEXT_MUTED};text-align:center;">
                  expires in <span style="color:${ACCENT_BRIGHT};font-weight:700;">${minutes} minutes</span> · single use
                </p>
              </td>
            </tr>
            <tr>
              <td style="padding:22px 24px 0 24px;">
                <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">
                  <tr>
                    <td style="border-top:1px solid ${BORDER_SOFT};padding-top:16px;">
                      <p style="margin:0;font-family:${SANS};font-size:12px;line-height:20px;color:${TEXT_DIM};">
                        If you did not request this code, ignore this e-mail — nobody can sign in without
                        it. The Archive will never ask you to share a code with anyone.
                      </p>
                    </td>
                  </tr>
                </table>
              </td>
            </tr>
            <tr>
              <td style="padding:20px 24px 24px 24px;">
                <p style="margin:0;font-family:${MONO};font-size:10px;line-height:16px;letter-spacing:1px;color:${TEXT_DIM};word-break:break-all;">
                  sent to ${safeEmail}
                </p>
              </td>
            </tr>
          </table>
          <p style="margin:14px 0 0 0;font-family:${MONO};font-size:9px;letter-spacing:2px;text-transform:uppercase;color:#4a4a52;">
            ${safeBrand} · automated message
          </p>
        </td>
      </tr>
    </table>
  </body>
</html>`;

  return { subject, html, text };
}
