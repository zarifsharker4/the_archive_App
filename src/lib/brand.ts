/** Single source of truth for the app brand string across the SPA. */

export const brand: {
  titles: {
    app: string;
    "app-short": string;
  };
  author: string;
  /**
   * Display name every outbound system email is sent under. It must stay
   * byte-identical to `AUTH_EMAIL_SENDER_NAME` in `src/convex/auth/emailOtp.ts`,
   * which is the constant the mailer actually puts in the `From` header.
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
    name: "Hawkins Lab - The Archive",
    address: process.env.CONVEX_EMAIL_FROM ?? "noreply@thearchive.app",
    replyTo: process.env.CONVEX_EMAIL_FROM ?? "noreply@thearchive.app",
    footer:
      "This message was sent by Hawkins Lab - The Archive on behalf of the account that triggered it.\nIf you did not request this code, ignore it.",
  },
  badge: "/the-archive-badge.svg",
  logoUrl: "/the-archive-badge.svg",
};
