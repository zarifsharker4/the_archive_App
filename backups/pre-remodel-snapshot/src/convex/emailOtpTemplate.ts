/**
 * The Archive's e-mail OTP message.
 *
 * The layout, palette and sender identity all come from `emailTheme.ts`, so
 * the code mail and the passwordless magic-link mail are visibly the same
 * message from the same place: darkest black, neon red, Hawkins Lab header,
 * "THE ARCHIVE" emblem, the sending site URL and the support mailbox.
 *
 * The Apps Script gateway mails exactly this markup (it receives `html` and
 * `text` in its POST body), and its own fallback template mirrors the same
 * shell for a caller that sends only a code.
 */

import {
  ARCHIVE_DISPLAY_NAME,
  ARCHIVE_LINK_TTL_MINUTES,
  renderHawkinsEmail,
} from "./emailTheme";

export type ArchiveOtpEmailInput = {
  /** The six-digit code. Rendered exactly as given. */
  code: string;
  /** Address the mail is going to, echoed in the footer. */
  email: string;
  /** Badge text, e.g. "Verify your account through email OTP". */
  purpose: string;
  /** Minutes the code stays valid. */
  expiresMinutes: number;
  /** Kept for callers that pass a wordmark; the house brand is authoritative. */
  brandName?: string;
};

export type ArchiveOtpEmail = {
  subject: string;
  html: string;
  text: string;
};

export function renderArchiveOtpEmail({
  code,
  email,
  purpose,
  expiresMinutes,
  brandName = ARCHIVE_DISPLAY_NAME,
}: ArchiveOtpEmailInput): ArchiveOtpEmail {
  const minutes = Math.max(
    1,
    Math.round(expiresMinutes || ARCHIVE_LINK_TTL_MINUTES),
  );
  const brand = (brandName || ARCHIVE_DISPLAY_NAME).trim();

  const mail = renderHawkinsEmail({
    subject: `${code} is your verification code`,
    appTag: "email-otp · verification",
    badge: purpose,
    heading: "Your access code",
    intro:
      "Enter this code on the sign-in screen to continue. It works once and only from this request.",
    preheader: `${code} is your ${brand} verification code — valid for ${minutes} minutes.`,
    code,
    expiresMinutes: minutes,
    recipient: email,
  });

  return { subject: mail.subject, html: mail.html, text: mail.text };
}
