/**
 * Session end, told apart from a deliberate sign-out.
 *
 * Two markers live in `sessionStorage` for the rest of the tab:
 *
 *   • `archive.signout.deliberate` — written by every "Sign out" button (see
 *     `hooks/use-auth.ts`) immediately before the session is dropped. A session
 *     that disappears with this marker is expected, so nothing is explained.
 *   • `archive.session.expired` — written when a session disappears without a
 *     sign-out, together with the page the person was on. The sign-in screen
 *     reads it, shows "Session expired. Sign in again." and returns the person
 *     to that page after the new sign-in.
 *
 * A session can end many ways (refresh token rejected, tab asleep for days,
 * token cleared by the browser). None of them used to say anything: the app
 * just looked signed out. This file is the one place that decides which of
 * them deserves a sentence.
 */

const DELIBERATE_KEY = "archive.signout.deliberate";
const EXPIRED_KEY = "archive.session.expired";

/** How long a sign-out press explains a session that has gone. */
const DELIBERATE_TTL_MS = 60_000;

function read(key: string): string | null {
  try {
    return sessionStorage.getItem(key);
  } catch {
    return null;
  }
}

function write(key: string, value: string): void {
  try {
    sessionStorage.setItem(key, value);
  } catch {
    /* private mode — the line is nice to have, never required */
  }
}

function clear(key: string): void {
  try {
    sessionStorage.removeItem(key);
  } catch {
    /* nothing to clear */
  }
}

/** Record that the person pressed "Sign out" on purpose. */
export function markDeliberateSignOut(): void {
  write(DELIBERATE_KEY, String(Date.now()));
}

/** True when a recent deliberate sign-out explains the missing session. */
export function consumeDeliberateSignOut(): boolean {
  const raw = read(DELIBERATE_KEY);
  if (!raw) return false;
  clear(DELIBERATE_KEY);
  const at = Number(raw);
  return Number.isFinite(at) && Date.now() - at < DELIBERATE_TTL_MS;
}

/** Record a session that ended by itself, and where the person was. */
export function markSessionExpired(returnTo: string): void {
  write(EXPIRED_KEY, returnTo || "/dashboard");
}

/** Read (and clear) the page a session ended on. */
export function consumeSessionExpired(): string | null {
  const path = read(EXPIRED_KEY);
  clear(EXPIRED_KEY);
  if (!path || !path.startsWith("/") || path.startsWith("//")) return null;
  return path;
}
