/**
 * Single source of truth for the Convex deployment URL.
 *
 * `VITE_CONVEX_URL` is baked in at build time. On a fresh Vercel project where
 * the environment variable has not been added yet, falling back to the
 * known-good deployment keeps the app booting instead of showing a blank page
 * (and a DEPLOYMENT_NOT_FOUND / 404 for every Convex call).
 *
 * Add `VITE_CONVEX_URL` in Vercel → Settings → Environment Variables to point
 * at your own deployment; this fallback only exists so a bare deploy works.
 */
const FALLBACK_CONVEX_URL = "https://cheery-starfish-247.convex.cloud";

const raw = (import.meta.env.VITE_CONVEX_URL as string | undefined)?.trim();

export const CONVEX_URL: string = raw && raw.length > 0 ? raw : FALLBACK_CONVEX_URL;

export const HAS_EXPLICIT_CONVEX_URL: boolean = Boolean(raw && raw.length > 0);
