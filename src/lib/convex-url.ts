/**
 * Single source of truth for the Convex deployment URL.
 *
 * The Archive runs on **one** Convex deployment shared by every host — the
 * Freebuff preview, local dev and the Vercel production site. That shared
 * backend is what makes identities, roles and records persist for every user,
 * so the URL must never silently drift.
 *
 * Resolution order:
 *   1. `VITE_CONVEX_URL` (or `VITE_CONVEX_DEPLOYMENT_URL`) — baked in at build
 *      time. Vite inlines these, so on Vercel they must exist *before* the
 *      build runs (Vercel → Settings → Environment Variables → Production).
 *   2. The pinned production deployment below. This is what "locked in" means:
 *      a bare Vercel deploy with no env vars still talks to the same backend as
 *      the preview instead of showing a blank page / DEPLOYMENT_NOT_FOUND.
 *
 * Whatever the source, the value is validated as an http(s) URL; a malformed
 * env var falls back to the pinned deployment and says so in the console
 * instead of constructing a broken client.
 */

/** The canonical production deployment. Change this only when the backend moves. */
const PINNED_CONVEX_URL = "https://cheery-starfish-247.convex.cloud";

function normalize(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const value = raw.trim().replace(/\/+$/, "");
  return value.length > 0 ? value : null;
}

function isUsableUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return (
      (url.protocol === "https:" || url.protocol === "http:") &&
      url.hostname.length > 0
    );
  } catch {
    return false;
  }
}

const candidates: Array<{ name: string; value: string | null }> = [
  { name: "VITE_CONVEX_URL", value: normalize(import.meta.env.VITE_CONVEX_URL) },
  {
    name: "VITE_CONVEX_DEPLOYMENT_URL",
    value: normalize(import.meta.env.VITE_CONVEX_DEPLOYMENT_URL),
  },
  {
    name: "VITE_PUBLIC_CONVEX_URL",
    value: normalize(import.meta.env.VITE_PUBLIC_CONVEX_URL),
  },
];

const fromEnv = candidates.find(
  (candidate): candidate is { name: string; value: string } =>
    candidate.value !== null && isUsableUrl(candidate.value),
);

const rejected = candidates.find(
  (candidate) => candidate.value !== null && !isUsableUrl(candidate.value),
);

if (rejected) {
  console.warn(
    `[convex] Ignoring ${rejected.name}="${rejected.value}" — not a valid deployment URL.`,
  );
} else if (!fromEnv) {
  console.info(
    `[convex] Using the pinned deployment ${PINNED_CONVEX_URL}. ` +
      "Set VITE_CONVEX_URL (Vercel → Settings → Environment Variables) to override.",
  );
}

export const CONVEX_URL: string = fromEnv ? fromEnv.value : PINNED_CONVEX_URL;

export const HAS_EXPLICIT_CONVEX_URL: boolean = Boolean(fromEnv);

/** Which source won, for diagnostics and the verify script. */
export const CONVEX_URL_SOURCE: "env" | "pinned" = fromEnv ? "env" : "pinned";

export { PINNED_CONVEX_URL };

/**
 * The deployment's HTTP-actions origin (`https://<name>.convex.site`).
 *
 * `CONVEX_URL` points at the RPC origin (`.convex.cloud`), which only serves
 * the query/mutation/action protocol. HTTP actions — including the AI Studio
 * streaming endpoint at `/ai/stream` — live on the sibling `.convex.site`
 * host, so it is derived here rather than being a second hardcoded value that
 * could drift from the pinned deployment.
 */
export function toConvexSiteUrl(deploymentUrl: string): string {
  return deploymentUrl
    .replace(/\.convex\.cloud\/?$/, ".convex.site")
    .replace(/\/+$/, "");
}

export const CONVEX_HTTP_URL: string = toConvexSiteUrl(CONVEX_URL);
