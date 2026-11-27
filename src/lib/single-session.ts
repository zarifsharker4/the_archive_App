/**
 * SINGLE SESSION MODE.
 *
 * An optional switch on the sign-in screen. When it is ON, signing in works
 * exactly as usual for the rest of that visit — but the account is never
 * resumed later: the next time The Archive is opened (a reload, a new tab, a
 * browser restart, a search hit later in the day) the stored session is dropped
 * and the visitor lands back on the landing page, signed out.
 *
 * Three pieces make that work:
 *
 *   • A localStorage flag remembers the visitor's choice, so the screen can
 *     show the switch in the position they left it.
 *   • A localStorage marker records that this device signed in. It survives a
 *     reload, a new tab and a browser restart — precisely the visits that must
 *     not resume the account — and `installSingleSessionOnLoad` wipes the
 *     stored session before the provider ever reads it.
 *   • A sessionStorage flag tells the just-loaded document to route home. It is
 *     deliberately per-document: it is consumed once, by that one load.
 *
 * When the switch is OFF, nothing here runs and the normal persistent session
 * behaves exactly as before.
 */

/** The visitor's saved preference ("1" = single session mode is ON). */
const PREFERENCE_KEY = "archive.single-session";

/** Present once this device has signed in with the switch on. */
const LIVE_KEY = "archive.single-session.live";

/** Set for the one load that dropped a session, so the app can route home. */
const CLEARED_KEY = "archive.single-session.cleared";

/**
 * The prefix of every storage key Convex Auth writes.
 *
 * `@convex-dev/auth` namespaces its storage as `${key}_${namespace}`, where the
 * namespace is the Convex client address with non-alphanumeric characters
 * stripped (`useNamespacedStorage` in `@convex-dev/auth/src/react/client.tsx`).
 * For this deployment that resolves to:
 *
 *   `__convexAuthJWT_httpsdashingduck771convexcloud`
 *   `__convexAuthRefreshToken_httpsdashingduck771convexcloud`
 *   `__convexAuthOAuthVerifier_…` (only while an OAuth redirect is in flight)
 *
 * Matching the shared `__convexAuth` prefix therefore covers the live token, the
 * refresh token and any future key, under every deployment namespace — a stale
 * session left by a previous Convex URL is dropped as well.
 */
const CONVEX_AUTH_KEY_PREFIX = "__convexAuth";

/** The account switcher's registry, which also snapshots session tokens. */
const ACCOUNTS_REGISTRY_KEY = "archive.accounts";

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
  // Turning the mode off abandons any pending "signed in" marker, so the next
  // load keeps the session instead of dropping it.
  if (!enabled) store.removeItem(LIVE_KEY);
}

/**
 * Called the moment a sign-in succeeds. With the switch on, it marks this
 * device as the one holding the session; the next document load is what tears
 * it down.
 */
export function markSingleSessionSignedIn(): void {
  if (!isSingleSessionEnabled()) return;
  try {
    safeLocal()?.setItem(LIVE_KEY, "1");
  } catch {
    /* private mode — the load-time sweep simply finds nothing to clear */
  }
}

/** Forget the marker (sign-out, account switch). */
export function clearSingleSessionMarker(): void {
  try {
    safeLocal()?.removeItem(LIVE_KEY);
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
 * Drop the session snapshots the account switcher keeps.
 *
 * `lib/accounts.ts` copies the live JWT and refresh token into its registry so
 * a saved slot can resume without a round trip. Those copies are the same
 * session — leaving them behind would mean the device still holds a usable
 * token after Single Session Mode promised it would not. Account identity,
 * labels and avatars stay, so the tray is unchanged apart from needing a fresh
 * sign-in.
 */
function clearSnapshottedSessions(): void {
  const store = safeLocal();
  if (!store) return;
  try {
    const raw = store.getItem(ACCOUNTS_REGISTRY_KEY);
    if (!raw) return;
    const rows: unknown = JSON.parse(raw);
    if (!Array.isArray(rows)) return;
    let changed = false;
    const cleared = rows.map((row: Record<string, unknown>) => {
      if (!row || (!row.jwt && !row.refresh)) return row;
      changed = true;
      const copy = { ...row };
      delete copy.jwt;
      delete copy.refresh;
      return copy;
    });
    if (changed) store.setItem(ACCOUNTS_REGISTRY_KEY, JSON.stringify(cleared));
  } catch {
    /* unreadable registry — the token sweep above already signed us out */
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
  const store = safeLocal();
  const session = safeSession();
  if (!store) return false;
  try {
    // A marker from an earlier document means this is a later visit — reload,
    // new tab or a fresh browser session: the account must not still be signed
    // in.
    if (store.getItem(LIVE_KEY)) {
      store.removeItem(LIVE_KEY);
      clearStoredAuthTokens();
      clearSnapshottedSessions();
      session?.setItem(CLEARED_KEY, "1");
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

/**
 * Clear the session the moment the site is closed or the tab is unloaded.
 *
 * The load-time sweep above covers the next visit; this covers the promise
 * itself — "the session is cleared as soon as you close the website". Both are
 * needed: `pagehide` is the one event that reliably fires on mobile Safari and
 * Android when a tab is backgrounded or killed, and `beforeunload` covers a
 * desktop close where `pagehide` may be skipped. The flag is checked on every
 * event, so turning the mode off restores normal persistent sessions and this
 * handler becomes a no-op.
 *
 * Returns a cleanup function so a test or a hot-reload can detach it.
 */
export function installSingleSessionUnloadCleanup(): () => void {
  if (typeof window === "undefined") return () => undefined;

  let cleared = false;
  const clearNow = () => {
    if (cleared) return;
    if (!isSingleSessionEnabled()) return;
    cleared = true;
    try {
      clearStoredAuthTokens();
      clearSnapshottedSessions();
      safeLocal()?.removeItem(LIVE_KEY);
    } catch {
      /* the tab is going away; nothing else can be done */
    }
  };

  const onPageHide = () => clearNow();
  const onBeforeUnload = () => clearNow();

  window.addEventListener("pagehide", onPageHide);
  window.addEventListener("beforeunload", onBeforeUnload);

  return () => {
    window.removeEventListener("pagehide", onPageHide);
    window.removeEventListener("beforeunload", onBeforeUnload);
  };
}

/**
 * The notice shown when a sign-in or account creation starts, as specified.
 * Kept beside the longer explanation so both screens quote the same words.
 */
export const SINGLE_SESSION_NOTICE =
  "You are signing in or creating an account on this device. You can enable Single Session Mode—when turned on, only one session is kept on this device and the session is cleared as soon as you close the website.";

/** The explanation shown beside the switch on the sign-in screen. */
export const SINGLE_SESSION_EXPLANATION =
  "If this is on, this device will not keep you signed in: the next time you open or search The Archive — even right after signing in — you will start at the landing page instead of resuming the account. Turn it off to stay signed in on this device.";
