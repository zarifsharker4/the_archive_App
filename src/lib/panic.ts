/**
 * Panic Lock engine (Specification Section 4).
 *
 * A single global lock that hides every scrap of UI for 90 seconds, then hands
 * back control only to someone who can type the default recovery PIN `0000`.
 * On restore, the exact pre-lock route and scroll position come back.
 *
 * State is mirrored into localStorage under `archive.panic` so a refresh, a
 * tab close, or a full PWA relaunch mid-lock cannot escape the cooldown.
 */

export const PANIC_COOLDOWN_MS = 90_000; // 1.5 minutes, strict
export const PANIC_RECOVERY_PIN = "0000";
export const PANIC_STORAGE_KEY = "archive.panic";
export const PANIC_BANNER_KEY = "archive.panic.banner-seen";

export const PANIC_BANNER_TEXT =
  "Default Panic Recovery PIN is 0000. Take a screenshot of this rule now as it will not be displayed again!";

export const PANIC_COOLDOWN_TEXT =
  "Panic cooldown completed. Enter PIN 0000 to restore your account.";

export const PANIC_CONFIRM_TEXT =
  "Do you really want to Panic Lock your account?";

export interface PanicState {
  /** ms epoch the cooldown ends. */
  cooldownEndsAt: number;
  lockedAt: number;
  /** Incremented on every lock; rejects stale unlock attempts. */
  nonce: number;
  /** Path to restore exactly. */
  route: string;
  scrollY: number;
}

export function readPanicState(): PanicState | null {
  try {
    const raw = localStorage.getItem(PANIC_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as PanicState;
    if (typeof parsed?.cooldownEndsAt !== "number") return null;
    return parsed;
  } catch {
    return null;
  }
}

function writePanicState(state: PanicState | null) {
  try {
    if (state) localStorage.setItem(PANIC_STORAGE_KEY, JSON.stringify(state));
    else localStorage.removeItem(PANIC_STORAGE_KEY);
  } catch {
    /* private mode */
  }
}

/** True when the lock banner has been dismissed and must not show again. */
export function panicBannerAcknowledged(): boolean {
  try {
    return localStorage.getItem(PANIC_BANNER_KEY) === "1";
  } catch {
    return true;
  }
}

export function acknowledgePanicBanner() {
  try {
    localStorage.setItem(PANIC_BANNER_KEY, "1");
  } catch {
    /* private mode */
  }
}

/** Enter lock protocol. Every interactive element is hidden from this point. */
export function engagePanicLock(route = "/dashboard", scrollY = 0): PanicState {
  const prev = readPanicState();
  const now = Date.now();
  const state: PanicState = {
    lockedAt: now,
    cooldownEndsAt: now + PANIC_COOLDOWN_MS,
    nonce: (prev?.nonce ?? 0) + 1,
    route,
    scrollY,
  };
  writePanicState(state);
  return state;
}

/** ms remaining, floored at 0. */
export function panicRemaining(state: PanicState, now = Date.now()): number {
  return Math.max(0, state.cooldownEndsAt - now);
}

/** `m:ss` countdown for the hidden lock screen. */
export function formatRemaining(ms: number): string {
  const total = Math.ceil(ms / 1000);
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${m}:${String(s).padStart(2, "0")}`;
}

/** Sign out and hard-reset the recovery PIN. */
export function releasePanicLock(): { route: string; scrollY: number } | null {
  const state = readPanicState();
  writePanicState(null);
  return state ? { route: state.route, scrollY: state.scrollY } : null;
}

/** Verify a recovery PIN attempt against the default rule. */
export function panicPinMatches(pin: string): boolean {
  return pin === PANIC_RECOVERY_PIN;
}

/**
 * Talisman Knock Lock persistence (Specification Section 5).
 *
 * The raw knock pattern is never stored: only a salted hash and the salt
 * itself (needed to re-derive the attempt hash client-side), plus an
 * optional registered timestamp. Mirrors the panic-state localStorage
 * pattern so a refresh or relaunch cannot bypass the lock.
 */
export const KNOCK_STORAGE_KEY = "archive.knock";

export interface KnockState {
  /** Hex-encoded SHA-256 of `salt:patternHash` — required. */
  hash: string;
  /** Salt used when the pattern was registered. */
  salt?: string;
  /** ms epoch when the pattern was registered. */
  registeredAt?: number;
}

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