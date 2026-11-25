/**
 * BEYOND THE GATE — editable manifesto configuration.
 *
 * Shared by the Master Controls editor (`convex/gateManifesto.ts`) and the
 * public page (`components/archive/BeyondTheGate.tsx`). The defaults below are
 * the only hard-coded copy left: as soon as a Dungeon Master saves the
 * manifesto, the `gateManifesto` row wins and every visitor sees that version.
 */

export interface GateManifestoConfig {
  eyebrow: string;
  title: string;
  subtitle: string;
  /** Paragraphs separated by blank lines. */
  body: string;
  closingLabel: string;
  signature: string;
  /** Bottom slot: the slim manifesto button. */
  buttonEnabled: boolean;
  buttonLabel: string;
  buttonHref: string;
  /** Bottom slot: optional featured ad that replaces the slim button. */
  featuredAdEnabled: boolean;
  adBadge: string;
  adTitle: string;
  adCopy: string;
  adHref: string;
  adCtaLabel: string;
}

export const DEFAULT_GATE_MANIFESTO: GateManifestoConfig = {
  eyebrow: "The Archive",
  title: "BEYOND THE GATE",
  subtitle:
    "At the ICT lab / when the gates were shut and nothing could cross",
  body: [
    "Dear reader,",
    "I started building The Archive because of a situation that frustrated me more than almost anything else. I was sitting in an ICT lab—or at a computer that was not mine—with work I had made right in front of me. I just wanted to send that file or useful thing over to my own device. To do it cleanly, I needed a social media account or chat app I usually use. Yet on that machine, inside that lab, those sites were blocked, signed out, or out of reach when I needed them most.",
    "Being stuck like that is exhausting. Your own work is sitting right there on the screen, you know it belongs to you, and still you cannot easily bring it to your own device because an outside platform is in the way. A blocked network, a missing login, or an awkward step stops something simple before it even starts.",
    "One day, hitting that same wall again, I thought about building an archive. Not a noisy social feed full of distractions, and not another place where useful work gets buried. I wanted a space I could reach and shape myself, keep my files and notes in order, connect the tools I actually use, and get things done without depending on a blocked site first.",
    "At first it was only an idea born out of annoyance. Then came the late nights—testing things on my own, fixing bugs, changing what did not work, and pushing updates step by step until it was actually live and usable.",
    "I did not build this to chase crowds or copy loud websites. I wanted something calmer, more direct, and built around real utility rather than empty polish. Every time a rough idea turned into something I could actually open and use, that old lab wall felt a little less heavy.",
    "Whenever you find yourself blocked by a restricted network or a broken transfer while trying to move your own work forward, you will already understand why this exists.",
    "And that's why The Archive came live.",
  ].join("\n\n"),
  closingLabel: "Yours,",
  signature: "The Archive",
  buttonEnabled: true,
  buttonLabel: "Beyond the Gate",
  buttonHref: "/beyond-the-gate",
  featuredAdEnabled: false,
  adBadge: "Featured",
  adTitle: "Featured slot",
  adCopy: "",
  adHref: "",
  adCtaLabel: "Open",
};

/** Character ceilings enforced on the server and mirrored in the editor. */
export const GATE_MANIFESTO_LIMITS = {
  eyebrow: 60,
  title: 80,
  subtitle: 160,
  body: 20000,
  closingLabel: 60,
  signature: 80,
  buttonLabel: 48,
  href: 500,
  adBadge: 24,
  adTitle: 80,
  adCopy: 240,
  adCtaLabel: 32,
} as const;

/** Trim, collapse whitespace and clamp a single-line field. */
export function cleanManifestoLine(
  value: string | undefined,
  fallback: string,
  max: number,
): string {
  const clean = (value ?? "").trim().replace(/\s+/g, " ").slice(0, max);
  return clean || fallback;
}

/**
 * Keep only safe destinations: same-origin paths and http(s) / mailto URLs.
 * Anything else (javascript:, data:, protocol-relative tricks) falls back, so
 * a saved configuration can never smuggle a script URL into an anchor.
 */
export function cleanManifestoHref(
  value: string | undefined,
  fallback: string,
): string {
  const raw = (value ?? "").trim().slice(0, GATE_MANIFESTO_LIMITS.href);
  if (!raw) return fallback;
  if (raw.startsWith("/") && !raw.startsWith("//")) return raw;
  if (/^https?:\/\/[^\s]+$/i.test(raw)) return raw;
  if (/^mailto:[^\s]+$/i.test(raw)) return raw;
  return fallback;
}

/** True when a configured destination leaves the app. */
export function isExternalHref(href: string): boolean {
  return /^https?:\/\//i.test(href) || /^mailto:/i.test(href);
}
