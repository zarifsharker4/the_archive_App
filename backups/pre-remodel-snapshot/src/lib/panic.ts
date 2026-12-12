/**
 * Talisman Knock Lock persistence.
 *
 * Legacy Panic Lock (the global duress lock, its gate, handlers, settings
 * card and server mirror) was permanently excised from the app — this module
 * now holds only the knock-pattern registration state used by the Talisman
 * Knock Lock component.
 *
 * The raw knock pattern is never stored: only a salted hash and the salt
 * itself (needed to re-derive the attempt hash client-side), plus an
 * optional registered timestamp. State lives in localStorage so a refresh or
 * relaunch cannot bypass the lock.
 */

export interface KnockState {
  /** Hex-encoded SHA-256 of `salt:patternHash` — required. */
  hash: string;
  /** Salt used when the pattern was registered. */
  salt?: string;
  /** ms epoch when the pattern was registered. */
  registeredAt?: number;
}

export const KNOCK_STORAGE_KEY = "archive.knock";

export function readKnockState(): KnockState | null {
  try {
    const raw = localStorage.getItem(KNOCK_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as KnockState;
    if (typeof parsed?.hash !== "string" || parsed.hash.length === 0) return null;
    return parsed;
  } catch {
    return null;
  }
}

export function writeKnockState(state: KnockState | null): void {
  try {
    if (state) localStorage.setItem(KNOCK_STORAGE_KEY, JSON.stringify(state));
    else localStorage.removeItem(KNOCK_STORAGE_KEY);
  } catch {
    /* private mode */
  }
}
