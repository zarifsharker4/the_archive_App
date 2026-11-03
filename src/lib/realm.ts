/**
 * The Dual-UI System — "Right Side Up" vs. "Upside Down".
 *
 * A pure state module: it owns whether the alternate Experimental UI projection
 * is active and where the user parked the draggable floating switch. It renders
 * nothing and touches no DOM of the default UI; the <RealmProvider> reads it
 * and mounts the atmosphere layers only while the Upside Down is active.
 *
 * Persistence is deliberately **session-only** (`sessionStorage`, never
 * `localStorage`): a user always enters the application on the default
 * "Right Side Up" UI — every fresh entry starts there. The projection survives
 * navigation and reloads inside the same session (the switching happens
 * reactively, with no reload), and it evaporates the moment the session ends.
 *
 * The ghost account of the same name (`src/lib/upsidedown.ts`) is unrelated
 * and is left untouched; every key and event here is namespaced `archive.realm`.
 */

const PROJECTION_KEY = "archive.realm.projection";
const SWITCH_POSITION_KEY = "archive.realm.switch-position";
const PROJECTION_EVENT = "archive:realm-projection";

/** Session-scoped mirror, so private-mode WebViews still toggle. */
let upsideDownMemory = false;

export function isUpsideDown(): boolean {
  try {
    const raw = sessionStorage.getItem(PROJECTION_KEY);
    if (raw !== null) upsideDownMemory = raw === "upside-down";
  } catch {
    /* storage unavailable — fall back to memory */
  }
  return upsideDownMemory;
}

/**
 * Enter or leave the Upside Down. Fires the projection event so every
 * subscriber (provider, settings cards, the floating switch) re-renders in the
 * same tick — the transition is animated, never a reload.
 */
export function setUpsideDown(on: boolean): void {
  upsideDownMemory = on;
  try {
    if (on) sessionStorage.setItem(PROJECTION_KEY, "upside-down");
    else sessionStorage.removeItem(PROJECTION_KEY);
  } catch {
    /* private mode */
  }
  try {
    window.dispatchEvent(new Event(PROJECTION_EVENT));
  } catch {
    /* a listener crashed: the flag is already flipped */
  }
}

export function subscribeUpsideDown(listener: () => void): () => void {
  window.addEventListener(PROJECTION_EVENT, listener);
  return () => window.removeEventListener(PROJECTION_EVENT, listener);
}

export interface RealmSwitchPosition {
  x: number;
  y: number;
}

/**
 * Where the user dragged the floating switch during this session. Falls back
 * to the default docked spot (top center) whenever nothing was persisted or
 * the stored numbers are unusable.
 */
export function readSwitchPosition(): RealmSwitchPosition | null {
  try {
    const raw = sessionStorage.getItem(SWITCH_POSITION_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<RealmSwitchPosition>;
    if (
      typeof parsed.x === "number" &&
      Number.isFinite(parsed.x) &&
      Math.abs(parsed.x) < 100000 &&
      typeof parsed.y === "number" &&
      Number.isFinite(parsed.y) &&
      Math.abs(parsed.y) < 100000
    ) {
      return { x: parsed.x, y: parsed.y };
    }
  } catch {
    /* malformed or unavailable — default position */
  }
  return null;
}

export function writeSwitchPosition(position: RealmSwitchPosition): void {
  try {
    sessionStorage.setItem(SWITCH_POSITION_KEY, JSON.stringify(position));
  } catch {
    /* private mode — the switch just resets next session */
  }
}
