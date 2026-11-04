/**
 * The Dual-UI System — "Right Side Up" vs. "Upside Down".
 *
 * A pure state module: it owns whether the alternate Experimental UI projection
 * is active. It renders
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
 * subscriber (provider, settings cards) re-renders in the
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
