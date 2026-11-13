/** Single source of truth for the app brand string across the SPA. */

export const brand: {
  titles: {
    app: string;
    "app-short": string;
  };
  author: string;
  /**
   * Display name the app's own outbound system email is sent under. Sign-in
   * codes are sent by Brevo (`convex/brevo.ts`), not by this mailer.
   */
  emailSender: {
    name: string;
    address: string;
    replyTo: string;
    footer: string;
  };
  badge: string;
  logoUrl: string;
} = {
  titles: {
    app: "The Archive",
    "app-short": "The Archive",
  },
  author: "The Archive",
  emailSender: {
    name: "The Archive",
    address: process.env.CONVEX_EMAIL_FROM ?? "noreply@thearchive.app",
    replyTo: process.env.CONVEX_EMAIL_FROM ?? "noreply@thearchive.app",
    footer:
      "This message was sent by The Archive on behalf of the account that triggered it.\nIf you did not request this code, ignore it.",
  },
  badge: "/the-archive-badge.svg",
  logoUrl: "/the-archive-badge.svg",
};
