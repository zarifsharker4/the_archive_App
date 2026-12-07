/**
 * ARCHIVE CHRONICLES — the in-app version history.
 *
 * One ordered list, newest first, rendered by
 * `components/archive/ArchiveChronicles.tsx`. Editing an entry is a data edit
 * here only; the component never hard-codes copy.
 *
 * `EASTER_EGGS` holds the subtle hints the Chronicles page teases but never
 * spells out.
 */

export interface ChronicleEntry {
  version: string;
  /** ISO date, shown as-is so the history reads consistently. */
  date: string;
  title: string;
  summary: string;
  changes: string[];
  /** Sections that were removed or replaced in this release. */
  removed?: string[];
  /** Short tag shown beside the version, e.g. "current". */
  badge?: string;
}

export const CHRONICLES: ChronicleEntry[] = [
  {
    version: "v0.5.0",
    date: "2026-12-07",
    title: "Hawkins Archive & the seven doors",
    summary:
      "The book library arrives with a 5-coin daily reading pass, alongside six new Hawkins-side instruments.",
    changes: [
      "Hawkins Archive: upload PDF, EPUB, TXT or Markdown books and publish them for everyone.",
      "A 5-coin daily pass unlocks unlimited reading across every book for the rest of the day.",
      "Rift Vault: passcode-encrypted dead drops with optional time locks.",
      "Hawkins Signal: a codename-only room on the old frequency.",
      "Mind Flayer Activity Radar, Vecna's Clock, Demogorgon Breach Alerts and these Chronicles.",
      "Know More About Us now stays closed until opened, then reveals the three creator cards.",
      "Pro/Ultra Settings carry a ghost-mode stealth partition with cloned decoy friends.",
    ],
    badge: "current",
  },
  {
    version: "v0.4.0",
    date: "2026-12-06",
    title: "Three creators, one gate",
    summary:
      "The single portfolio button became three cards, and The Grid learned to keep a secret.",
    changes: [
      "Know More About Us shows Zarif_s, Tawhid_Ahmed_Doha and Zayed Bin Mostafiz.",
      "Zarif_s opens /portfolio/index.html in a new tab, untouched.",
    ],
    removed: ["The single Know More About Us portfolio button"],
  },
  {
    version: "v0.3.0",
    date: "2026-12-05",
    title: "Send Gifts retired",
    summary:
      "The Send Gift section was removed end to end — screen, Grid tile, route, backend function and table.",
    changes: [
      "Archive Coins remains the only coin surface on The Grid.",
    ],
    removed: ["Send Gift screen", "Send Gifts Grid tile", "gifts backend table"],
  },
  {
    version: "v0.2.0",
    date: "2026-12-04",
    title: "The economy settles",
    summary:
      "Guest sessions keep free Henderson AI, Grid downloads cost 25 coins, and the daily login grant is the whole streak reward.",
    changes: [
      "Guests never pay for Henderson AI.",
      "Every Grid file download costs 25 Archive Coins on every tier.",
      "No monthly streak bonus: 50 coins a day is the full allocation.",
    ],
    removed: ["The 30-day 500-coin streak gift"],
  },
  {
    version: "v0.1.0",
    date: "2026-11-20",
    title: "The Archive opens",
    summary:
      "Drops on OLED black: the Feed, Cerebro, the Nina Project, the Vault and Master Controls.",
    changes: [
      "Accounts, invitations and Pro/Ultra tiers.",
      "Cerebro direct messages, Hellfire groups and the anonymous Nina Project.",
      "A device-local vault with PIN and WebAuthn unlock.",
    ],
  },
];

/** Hints, never answers. Each one points at something already in the app. */
export const EASTER_EGGS: string[] = [
  "The ghost beneath Nina Project only answers to Pro and Ultra.",
  "A clock that never reaches zero was never started.",
  "Vecna keeps no secrets from the breach log — only from you.",
  "The Rift Vault cannot read what it was never given. Neither can anyone else.",
  "Type a date into a dead drop and time becomes the second lock.",
];
