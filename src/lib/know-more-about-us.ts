/**
 * KNOW MORE ABOUT US — the single source of truth for the three credit cards
 * rendered under Beyond the Gate on The Grid.
 *
 * Editing a card (name, tags, role, portfolio) means editing `CREATOR_CARDS`
 * below and nothing else: `components/archive/KnowMoreAboutUs.tsx` only renders
 * whatever this file describes.
 *
 * A portfolio is described by `portfolio`, never by UI code:
 *
 *   • `{ status: "live", href: "/portfolio/index.html" }`
 *       Opens that destination in a new tab. For the bundled, self-contained
 *       HTML pages under `public/` (Vite copies them to the build untouched) or
 *       for any absolute URL.
 *
 *   • `{ status: "coming-soon", headline, message }`
 *       A styled placeholder in the app's own theme. To ship the real thing
 *       later, change `status` to `"live"` and add its `href` — no component or
 *       layout change is needed.
 */
export interface CreatorPortfolioLive {
  status: "live";
  /** Internal path (`/portfolio/index.html`) or an absolute https URL. */
  href: string;
  /** Shown on the card's status row. */
  cta: string;
}

export interface CreatorPortfolioComingSoon {
  status: "coming-soon";
  /** The placeholder dialog's title line. */
  headline: string;
  /** The placeholder dialog's body copy — keep it honest. */
  message: string;
  /** Shown on the card's status row. */
  cta: string;
}

export type CreatorPortfolio =
  | CreatorPortfolioLive
  | CreatorPortfolioComingSoon;

export interface CreatorCard {
  /** Stable key; also the placeholder dialog's identity. */
  id: string;
  name: string;
  /** Rendered as chips under the name, in this order. */
  tags: string[];
  /** One line of context between the name and the tags. */
  role: string;
  /** Monogram inside the card's sigil square. */
  monogram: string;
  portfolio: CreatorPortfolio;
}

export const CREATOR_CARDS: CreatorCard[] = [
  {
    id: "zarif-sharker",
    name: "Zarif Sharker",
    tags: ["Leader", "Creator", "/Dungeon_Master"],
    role: "Founder of The Archive",
    monogram: "ZS",
    // The bundled portfolio is untouchable: it is linked exactly as it ships.
    portfolio: {
      status: "live",
      href: "/portfolio/index.html",
      cta: "Open portfolio",
    },
  },
  {
    id: "tawhid-ahmed-doha",
    name: "Tawhid Ahmed Doha",
    tags: ["co-founder", "co-creator", "co-owner"],
    role: "Building The Archive with Zarif",
    monogram: "TD",
    portfolio: {
      status: "coming-soon",
      headline: "Doha's portfolio is coming soon",
      message:
        "There is no portfolio page for Tawhid Ahmed Doha yet. This card is reserved and ready — the work is still being written. Check back later.",
      cta: "Portfolio coming soon",
    },
  },
  {
    id: "zayed-bin-mostafiz",
    name: "Zayed Bin Mostafiz",
    tags: ["co-founder", "co-creator", "co-owner"],
    role: "Building The Archive with Zarif",
    monogram: "ZM",
    portfolio: {
      status: "coming-soon",
      headline: "Zayed's portfolio is coming soon",
      message:
        "There is no portfolio page for Zayed Bin Mostafiz yet. This card is reserved and ready — the work is still being written. Check back later.",
      cta: "Portfolio coming soon",
    },
  },
];
