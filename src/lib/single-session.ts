/**
 * SINGLE SESSION MODE.
 *
 * An optional switch on the sign-in screen. When it is ON, signing in works
 * exactly as usual for the rest of that visit — but the account is never
 * resumed later: the next time The Archive is opened (a reload, a reopened
 * tab, a search hit later in the day) the stored session is dropped and the
 * visitor lands back on the landing page, signed out.
 *
 * Two tiny pieces make that work:
 *
 *   • A localStorage flag remembers the visitor's choice, so the screen can
 *     show the switch in the position they left it.
 *   • A sessionStorage marker records that *this* browser tab signed in. A new
 *     document that finds a marker from a previous document load knows the
 *     session must not be carried over, so `installSingleSessionOnLoad` wipes
 *     the stored Convex Auth token before the provider ever reads it.
 *
 * When the switch is OFF, nothing here runs and the normal persistent
 * session behaves exactly as before.
 */

/** The visitor's saved preference ("1" = single session mode is ON). */
const PREFERENCE_KEY = "archive.single-session";

/** Present once a tab has signed in during the current document lifetime. */
const LIVE_KEY = "archive.single-session.live";

/** Set for the one load that dropped a session, so the app can route home. */
const CLEARED_KEY = "archive.single-session.cleared";

/** Every storage key Convex Auth writes its session under. */
const CONVEX_AUTH_KEY_PREFIX = "__convexAuth";

function safeLocal(): Storage | null {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

function safeSession(): Storage | null {
  try {
    return window.sessionStorage;
  } catch {
    return null;
  }
}

/** Is Single Session Mode switched on for this device? */
export function isSingleSessionEnabled(): boolean {
  return safeLocal()?.getItem(PREFERENCE_KEY) === "1";
}

/** Remember the visitor's choice from the sign-in screen. */
export function setSingleSessionEnabled(enabled: boolean): void {
  const store = safeLocal();
  if (!store) return;
  if (enabled) store.setItem(PREFERENCE_KEY, "1");
  else store.removeItem(PREFERENCE_KEY);
  if (!enabled) safeSession()?.removeItem(LIVE_KEY);
}

/**
 * Called the moment a sign-in succeeds. With the switch on, it marks this
 * document as the one holding the session; the next document load is what
 * tears it down.
 */
export function markSingleSessionSignedIn(): void {
  if (!isSingleSessionEnabled()) return;
  try {
    safeSession()?.setItem(LIVE_KEY, "1");
  } catch {
    /* private mode — the load-time sweep simply finds nothing to clear */
  }
}

/** Forget the marker (sign-out, account switch). */
export function clearSingleSessionMarker(): void {
  try {
    safeSession()?.removeItem(LIVE_KEY);
  } catch {
    /* nothing to clear */
  }
}

/**
 * Remove the stored Convex Auth session from localStorage.
 *
 * Runs at document start, before `ConvexAuthProvider` initialises, so the
 * provider's very first read already sees a signed-out client instead of a
 * restored session the page then has to fight.
 */
function clearStoredAuthTokens(): void {
  const store = safeLocal();
  if (!store) return;
  try {
    const stale: string[] = [];
    for (let i = 0; i < store.length; i += 1) {
      const key = store.key(i);
      if (key && key.startsWith(CONVEX_AUTH_KEY_PREFIX)) stale.push(key);
    }
    for (const key of stale) store.removeItem(key);
  } catch {
    /* a locked-down storage area must not block boot */
  }
}

/**
 * Run once per document, before React mounts.
 *
 * Returns `true` when a session was just dropped, which is the signal for the
 * router to send the visitor back to the landing page.
 */
export function installSingleSessionOnLoad(): boolean {
  if (!isSingleSessionEnabled()) return false;
  const session = safeSession();
  try {
    // A marker from an earlier document load means this is a later visit:
    // the account must not still be signed in.
    if (session?.getItem(LIVE_KEY)) {
      session.removeItem(LIVE_KEY);
      clearStoredAuthTokens();
      session.setItem(CLEARED_KEY, "1");
      return true;
    }
    return false;
  } catch {
    return false;
  }
}

/**
 * Consume the "a session was just dropped" flag once, so a component can route
 * home exactly once per dropped load.
 */
export function consumeSingleSessionCleared(): boolean {
  const session = safeSession();
  if (!session) return false;
  try {
    if (session.getItem(CLEARED_KEY) !== "1") return false;
    session.removeItem(CLEARED_KEY);
    return true;
  } catch {
    return false;
  }
}

/** The explanation shown beside the switch on the sign-in screen. */
export const SINGLE_SESSION_EXPLANATION =
  "If this is on, this device will not keep you signed in: the next time you open or search The Archive — even right after signing in — you will start at the landing page instead of resuming the account. Turn it off to stay signed in on this device.";
