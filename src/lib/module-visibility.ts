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

/**
 * Grid-only hidden modules — tiles hidden from The Grid while the rest of the
 * app (rail, drawer, Go menu) stays untouched. Restore one tile by removing
 * its key from this list.
 */
export const GRID_HIDDEN_MODULES: readonly string[] = [
  "ai", // AI Hub
  "zcode", // Zcode terminal
  "studio", // Archive Studio
  "shield", // Stego Shield
  "cerebro", // Cerebro Studio
  "notebook", // Notebook
  "breach", // Breach Alerts
];

const GRID_HIDDEN = new Set(GRID_HIDDEN_MODULES.map((key) => key.toLowerCase()));

/** True when a module key is hidden from The Grid tile list only. */
export function isGridModuleHidden(key: string | undefined): boolean {
  return key ? GRID_HIDDEN.has(key.toLowerCase()) : false;
}

/**
 * AI Hub assistant buttons — one switch. Set to `false` to bring every
 * assistant button, chat and link back on the AI Hub page.
 */
export const AI_PILLARS_HIDDEN = true;

/**
 * AI Hub in the navigation — one switch. Set to `false` to bring back the
 * AI Hub row in Workspace, the AI Studio rail entry and the phone bottom tab.
 */
export const AI_HUB_NAV_HIDDEN = true;

/**
 * AI parts of Z Code (the settings/API-key block and AI buttons) — one switch.
 * Set to `false` to bring them back on the Z Code page.
 */
export const ZCODE_AI_HIDDEN = true;
