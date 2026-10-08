/** Single source of truth for the app brand string across the SPA. */

export const brand: {
  titles: {
    app: string;
    "app-short": string;
  };
  author: string;
  emailSender: {
    name: string;
    address: string;
    replyTo: string;
    footer: string;
  };
  badge: string;
} = {
  titles: {
    app: "The Archive PWA",
    "app-short": "The Archive PWA",
  },
  author: "The Archive PWA",
  emailSender: {
    name: "The Archive PWA",
    address: process.env.CONVEX_EMAIL_FROM ?? "noreply@thearchive.app",
    replyTo: process.env.CONVEX_EMAIL_FROM ?? "noreply@thearchive.app",
    footer:
      "This message was sent by The Archive PWA on behalf of the account that triggered it.\nIf you did not request this code, ignore it.",
  },
  badge: "/the-archive-badge.svg",
};
