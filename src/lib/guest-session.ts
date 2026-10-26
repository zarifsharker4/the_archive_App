import { purgeLocalArchive, purgeServiceWorkerCaches } from "./purge";

/**
 * Guest sessions are strictly temporary and session-bound.
 *
 * A guest is a throwaway demo identity: the server picks the handle
 * (`@guest_1`, `@guest_2`, …), the visitor never types or renames anything, and
 * nothing about the session is allowed to outlive the tab. This module owns the
 * client half of that contract:
 *
 *   - `purgeGuestLocalState()` destroys every local trace — localStorage,
 *     sessionStorage, the IndexedDB vaults and the service-worker caches — with
 *     zero retention.
 *   - `isGuestSessionFromThisDocument()` distinguishes "this document load
 *     created the guest session" from "this document load inherited one".
 *     Refreshing or reopening the tab produces a new document id, so an
 *     inherited guest session is torn down instead of being resumed.
 *
 * The server-side half lives in `convex/profile.ts` (`claimGuestTag`) and
 * `convex/util.ts` (`isGuestTag`, `isGuestUser`).
 */

/** Every guest handle is `@guest_<n>`, allocated by the server in order. */
export const GUEST_TAG_PREFIX = "@guest_";

const GUEST_TAG_RE = /^@guest_\d+$/;

/** sessionStorage slot recording which document load created the guest session. */
const GUEST_DOC_KEY = "archive.guest.doc";

/**
 * Identifies the current document load.
 *
 * Computed once at module evaluation, so a reload (which re-evaluates every
 * module) always produces a different id while re-renders within one load share
 * it.
 */
export const GUEST_DOCUMENT_ID = `${Date.now().toString(36)}-${Math.random()
  .toString(36)
  .slice(2)}`;

/** Is this @tag a server-allocated guest handle? */
export function isGuestTag(tag: string | null | undefined): boolean {
  return GUEST_TAG_RE.test((tag ?? "").trim().toLowerCase());
}

/** A guest session: an anonymous session, or a `@guest_N` handle. */
export function isGuestUser(
  user: { tag?: string | null; isAnonymous?: boolean } | null | undefined,
): boolean {
  if (!user) return false;
  return !!user.isAnonymous || isGuestTag(user.tag);
}

/**
 * Record that the guest session was created by *this* document load.
 *
 * Called by the guest entry point the moment the session exists, so the guard
 * can tell an intentional guest visit from a resumed one.
 */
export function markGuestSessionActive(): void {
  try {
    sessionStorage.setItem(GUEST_DOC_KEY, GUEST_DOCUMENT_ID);
  } catch {
    /* private mode — the guard falls back to tearing the session down */
  }
}

/** sessionStorage slot recording that a guest entrance is still settling. */
const GUEST_ENTRANCE_KEY = "archive.guest.entrance";

/**
 * Mark that a Guest Account tap JUST minted its session and is about to
 * navigate into the dashboard.
 *
 * `signIn("anonymous")` resolves before `useConvexAuth()` observes the new
 * token, so for one render beat `RequireAuth` still sees `isAuthenticated:
 * false` — and its old guard instantly `<Navigate>`d to `/auth`, throwing the
 * guest onto the Sign-In page they had explicitly chosen not to use. The marker
 * lets `RequireAuth` hold that beat open instead of redirecting; it is cleared
 * the moment auth lands (or a few seconds later, so a genuinely failed tap
 * still falls through to the normal redirect).
 */
export function markGuestEntrancePending(): void {
  try {
    sessionStorage.setItem(GUEST_ENTRANCE_KEY, GUEST_DOCUMENT_ID);
  } catch {
    /* private mode — RequireAuth simply keeps its normal behaviour */
  }
}

/** Is a guest entrance from THIS document still settling? */
export function isGuestEntrancePending(): boolean {
  try {
    return sessionStorage.getItem(GUEST_ENTRANCE_KEY) === GUEST_DOCUMENT_ID;
  } catch {
    return false;
  }
}

/** The guest entrance finished (auth landed) or timed out — stop holding it. */
export function clearGuestEntrance(): void {
  try {
    const marker = sessionStorage.getItem(GUEST_ENTRANCE_KEY);
    if (marker === GUEST_DOCUMENT_ID) sessionStorage.removeItem(GUEST_ENTRANCE_KEY);
  } catch {
    /* nothing to clean */
  }
}

/** Was the live guest session created by this document load? */
export function isGuestSessionFromThisDocument(): boolean {
  try {
    return sessionStorage.getItem(GUEST_DOC_KEY) === GUEST_DOCUMENT_ID;
  } catch {
    return false;
  }
}

/**
 * Vaporise every local trace of a guest session.
 *
 * `keepPreferences: false` is deliberate: a guest leaves nothing behind, not
 * even an appearance preference. sessionStorage is cleared wholesale rather
 * than swept, because "zero retention" is the point.
 */
export async function purgeGuestLocalState(): Promise<void> {
  try {
    await purgeLocalArchive({ keepPreferences: false });
  } catch {
    /* best effort */
  }
  try {
    await purgeServiceWorkerCaches();
  } catch {
    /* best effort */
  }
  try {
    sessionStorage.clear();
  } catch {
    /* private mode */
  }
}
