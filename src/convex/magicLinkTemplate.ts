/**
 * MAGIC LINK E-MAIL TEMPLATE.
 *
 * Inline-styled, table-based HTML (Gmail and Outlook strip <style> blocks), in
 * the same dark-retro shell as the OTP mail so every Archive message looks like
 * it came from the same place.
 *
 * "Customizable" means the owner can change the presentation from the
 * deployment environment without touching code:
 *
 *   MAGIC_LINK_BRAND       — wordmark shown at the top (default "The Archive")
 *   MAGIC_LINK_SUBJECT     — subject line
 *   MAGIC_LINK_HEADING     — big heading in the body
 *   MAGIC_LINK_INTRO       — explanatory paragraph
 *   MAGIC_LINK_BUTTON      — button label
 *   MAGIC_LINK_FOOTER      — closing line
 *   MAGIC_LINK_ACCENT      — hex accent used for the rule and button
 */

const DEFAULT_ACCENT = "#ef4444";

function env(name: string, fallback: string): string {
  const value = (process.env[name] ?? "").trim();
  return value || fallback;
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export interface MagicLinkEmail {
  subject: string;
  html: string;
  text: string;
}

export function renderMagicLinkEmail(input: {
  link: string;
  expiresMinutes: number;
}): MagicLinkEmail {
  const brand = env("MAGIC_LINK_BRAND", "The Archive");
  const subject = env("MAGIC_LINK_SUBJECT", "Your one-time sign-in link");
  const heading = env("MAGIC_LINK_HEADING", "Sign in with one click");
  const intro = env(
    "MAGIC_LINK_INTRO",
    "You asked for a passwordless sign-in link. Open it on this device to finish signing in. If you did not ask for it, ignore this message — nothing changes.",
  );
  const button = env("MAGIC_LINK_BUTTON", "Sign in to The Archive");
  const footer = env(
    "MAGIC_LINK_FOOTER",
    "This link is single use and expires automatically. Never share it.",
  );
  const accent = /^#[0-9a-fA-F]{3,8}$/.test(env("MAGIC_LINK_ACCENT", DEFAULT_ACCENT))
    ? env("MAGIC_LINK_ACCENT", DEFAULT_ACCENT)
    : DEFAULT_ACCENT;

  const safeLink = escapeHtml(input.link);
  const minutes = Math.max(1, Math.round(input.expiresMinutes));

  const html = `<!doctype html>
<html lang="en"><head><meta charset="utf-8" /><meta name="viewport" content="width=device-width, initial-scale=1" /><meta name="color-scheme" content="dark" /></head>
<body style="margin:0;padding:0;background-color:#070709;">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background-color:#070709;">
    <tr><td align="center" style="padding:28px 14px;">
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:560px;width:100%;background-color:#101014;border:1px solid #26262c;border-radius:16px;overflow:hidden;">
        <tr><td style="height:3px;background-color:${accent};line-height:3px;font-size:0;">&nbsp;</td></tr>
        <tr><td style="padding:24px 24px 0 24px;">
          <p style="margin:0;font-family:'SFMono-Regular',Menlo,Consolas,monospace;font-size:13px;letter-spacing:5px;text-transform:uppercase;color:#f4f4f5;font-weight:700;">${escapeHtml(brand)}</p>
          <p style="margin:4px 0 0 0;font-family:'SFMono-Regular',Menlo,Consolas,monospace;font-size:10px;letter-spacing:2px;text-transform:uppercase;color:#71717a;">passwordless sign-in</p>
        </td></tr>
        <tr><td style="padding:20px 24px 0 24px;">
          <h1 style="margin:0;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;font-size:22px;line-height:30px;color:#f4f4f5;">${escapeHtml(heading)}</h1>
          <p style="margin:12px 0 0 0;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;font-size:14px;line-height:22px;color:#a1a1aa;">${escapeHtml(intro)}</p>
        </td></tr>
        <tr><td style="padding:24px 24px 0 24px;">
          <a href="${safeLink}" style="display:inline-block;padding:14px 22px;border-radius:12px;background-color:${accent};color:#ffffff;text-decoration:none;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;font-size:15px;font-weight:700;">${escapeHtml(button)}</a>
        </td></tr>
        <tr><td style="padding:18px 24px 0 24px;">
          <p style="margin:0;font-family:'SFMono-Regular',Menlo,Consolas,monospace;font-size:11px;line-height:18px;color:#71717a;">expires in ${minutes} minutes · single use</p>
        </td></tr>
        <tr><td style="padding:16px 24px 24px 24px;">
          <p style="margin:0;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;font-size:12px;line-height:19px;color:#71717a;">${escapeHtml(footer)}</p>
          <p style="margin:10px 0 0 0;font-family:'SFMono-Regular',Menlo,Consolas,monospace;font-size:10px;line-height:16px;color:#52525b;word-break:break-all;">${safeLink}</p>
        </td></tr>
      </table>
    </td></tr>
  </table>
</body></html>`;

  const text = [
    brand,
    "",
    heading,
    intro,
    "",
    `${button}: ${input.link}`,
    "",
    `This link expires in ${minutes} minutes and can be used once.`,
    footer,
  ].join("\n");

  return { subject, html, text };
}
