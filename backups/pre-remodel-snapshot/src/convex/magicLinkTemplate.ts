/**
 * PASSWORDLESS MAGIC-LINK e-mail.
 *
 * Same house theme as the OTP message (`emailTheme.ts`): darkest black, neon
 * red, Hawkins Lab header, the Archive emblem, the sending site URL, the
 * support mailbox and a single large sign-in button. The link is repeated as
 * selectable text under the button for clients that strip anchors.
 *
 * The fifteen-minute lifetime and the "you can safely ignore this" sentence
 * are part of the template, and they match the server's token TTL exactly.
 */

import {
  ARCHIVE_LINK_TTL_MINUTES,
  renderHawkinsEmail,
} from "./emailTheme";

export interface MagicLinkEmail {
  subject: string;
  html: string;
  text: string;
}

export function renderMagicLinkEmail(input: {
  link: string;
  expiresMinutes: number;
  /** Address the link was sent to, echoed in the footer. */
  email?: string;
}): MagicLinkEmail {
  const minutes = Math.max(
    1,
    Math.round(input.expiresMinutes || ARCHIVE_LINK_TTL_MINUTES),
  );

  const mail = renderHawkinsEmail({
    subject: "your passwordless sign-in link",
    appTag: "passwordless sign-in",
    badge: "single-use sign-in link",
    heading: "One tap back into The Archive",
    intro:
      "Open the button below on this device to finish signing in. The link works exactly once, then retires itself.",
    preheader: `Your ${minutes}-minute sign-in link for Hawkins Lab-The Archive.`,
    link: { url: input.link, label: "Sign in to The Archive" },
    expiresMinutes: minutes,
    recipient: input.email,
  });

  return { subject: mail.subject, html: mail.html, text: mail.text };
}
