/**
 * Hidden-module registry — one switch that controls which product modules are
 * reachable from the UI.
 *
 * Nothing here deletes code. Every hidden module keeps its component, route and
 * backend intact; only the buttons and list items that advertise it are
 * filtered out of The Grid hub, the desktop navigation rail, the mobile
 * three-line drawer and the desktop Go menu.
 *
 * ── Restore everything ───────────────────────────────────────────────────
 * Replace the array below with an empty array:
 *
 *     export const HIDDEN_MODULES: readonly string[] = [];
 *
 * That single edit brings every module back on all surfaces at once.
 * ─────────────────────────────────────────────────────────────────────────
 */
export const HIDDEN_MODULES: readonly string[] = [
  // Cerebro Studio is visible: the Cerebro DM surface and its dedicated
  // sub-flows (Ghost Inbox, New Chat, New Hellfire, New Click) link to it.
  "voice", // Voice Notebook
  "users", // User Directory
  "community", // Community (Forums remains the public board)
  "radar", // Radar Drop
];

const HIDDEN = new Set(HIDDEN_MODULES.map((key) => key.toLowerCase()));

/** True when a module key is present in the hidden registry. */
export function isModuleHidden(key: string | undefined): boolean {
  return key ? HIDDEN.has(key.toLowerCase()) : false;
}
