/**
 * QR code generation (Section 4).
 *
 * Renders a scannable QR as a data URL using the `qrcode` package (no network
 * round trip, works offline in the PWA). Kept in `lib/` so the profile and
 * drop-share surfaces share one implementation and one set of options.
 */

import QRCode from "qrcode";

export interface QrOptions {
  /** Rendered pixel size of the square. */
  size?: number;
  /** Quiet-zone width in modules. 4 is the spec default. */
  margin?: number;
  /** Foreground; defaults to the app's ink so it reads on a light card. */
  dark?: string;
  /** Background; defaults to transparent so it sits on any surface. */
  light?: string;
  /** 0 = auto (best for a colour logo), 1 = lowest, 40 = highest. */
  errorCorrection?: "L" | "M" | "Q" | "H";
}

export const QR_DEFAULTS: Required<Pick<QrOptions, "size" | "margin" | "errorCorrection">> = {
  size: 512,
  margin: 2,
  errorCorrection: "M",
};

/** Throws on an empty or non-http(s) payload — callers render the error. */
export function buildShareUrl(path: string, base?: string): string {
  const origin = base ?? (typeof window !== "undefined" ? window.location.origin : "");
  const clean = path.startsWith("/") ? path : `/${path}`;
  return `${origin}${clean}`;
}

/** Data URL for `<img src>` / download. */
export async function qrDataUrl(
  value: string,
  opts: QrOptions = {},
): Promise<string> {
  if (!value.trim()) throw new Error("Nothing to encode");
  const url = new URL(value, typeof window !== "undefined" ? window.location.origin : "https://localhost");
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new Error("Only http(s) links can be encoded in a QR code");
  }
  return await QRCode.toDataURL(value, {
    width: opts.size ?? QR_DEFAULTS.size,
    margin: opts.margin ?? QR_DEFAULTS.margin,
    errorCorrectionLevel: opts.errorCorrection ?? QR_DEFAULTS.errorCorrection,
    color: {
      dark: opts.dark ?? "#0a0a0a",
      light: opts.light ?? "#ffffff",
    },
  });
}

/**
 * Share link for a member profile.
 *
 * The route is `dashboard/u/:tag` — nested under `/dashboard`, not top-level.
 * The leading `@` is REQUIRED: tags are stored and resolved with it
 * (`resolveUserByTag` does an exact match), and the leading slash of a profile
 * tag has to survive URL encoding as `%40`.
 */
export async function qrProfileUrl(
  tag: string,
  opts: QrOptions = {},
): Promise<string> {
  return await qrDataUrl(buildShareUrl(profilePath(tag)), opts);
}

/** App-relative path to a profile, correctly encoded. */
export function profilePath(tag: string): string {
  const clean = tag.trim();
  if (!clean) throw new Error("Missing profile tag");
  return `/dashboard/u/${encodeURIComponent(clean.startsWith("@") ? clean : `@${clean}`)}`;
}

export async function qrDropUrl(
  dropId: string,
  opts: QrOptions = {},
): Promise<string> {
  if (!dropId.trim()) throw new Error("Missing drop id");
  return await qrDataUrl(buildShareUrl(`/dashboard/drop/${encodeURIComponent(dropId.trim())}`), opts);
}