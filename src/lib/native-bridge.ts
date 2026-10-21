/**
 * The command bus behind every desktop menu.
 *
 * Two producers feed it and one consumer handles the commands:
 *
 *   1. The in-app top menu bar (`DesktopMenubar`) — rendered on desktop
 *      layouts in both a browser tab and the Electron shell.
 *   2. Electron's native application menu (`electron/main.cjs`) — its
 *      accelerators fire even when the renderer has focus elsewhere. The
 *      preload script forwards them over IPC onto this same bus.
 *
 * Both therefore end up in one handler (`useMenuCommands` in the shell), so a
 * shortcut can never mean two different things depending on which surface
 * fired it, and every command works whether or not a native shell is present.
 */

export const MENU_COMMANDS = [
  "new-drop",
  "reload",
  "zoom-in",
  "zoom-out",
  "zoom-reset",
  "go-dashboard",
  "go-messages",
  "go-reserve",
  "go-community",
  "go-themes",
  "go-settings",
  "go-profile",
  "toggle-rail",
  "toggle-chat",
  "about",
  "shortcuts",
] as const;

export type MenuCommand = (typeof MENU_COMMANDS)[number];

export function isMenuCommand(value: string): value is MenuCommand {
  return (MENU_COMMANDS as readonly string[]).includes(value);
}

type Listener = (command: MenuCommand) => void;

const listeners = new Set<Listener>();

/** Chromium's current page zoom inside the desktop shell. */
let nativeZoom = 1;

/** Subscribes to menu commands. Returns the unsubscribe function. */
export function onMenuCommand(listener: Listener): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** Fires a command into the bus (used by the in-app menubar). */
export function emitMenuCommand(command: MenuCommand): void {
  for (const listener of [...listeners]) listener(command);
}

/**
 * Entry point for anything coming from outside the React tree — the IPC
 * message from `electron/main.cjs`. Unknown commands are dropped silently so
 * a newer native menu can talk to an older bundle without throwing.
 */
export function dispatchMenuCommand(raw: string): void {
  if (isMenuCommand(raw)) emitMenuCommand(raw);
}

let nativeWired = false;

/** Connects the preload bridge exactly once, on first subscription. */
function wireNativeMenu(): void {
  if (nativeWired) return;
  nativeWired = true;
  const bridge = typeof window === "undefined" ? undefined : window.archiveDesktop;
  if (!bridge?.onMenuCommand) return;
  bridge.onMenuCommand(dispatchMenuCommand);
}

/**
 * Page zoom that behaves the same everywhere: the desktop shell gets real
 * Chromium zoom, a browser tab falls back to CSS `zoom` on the root element
 * (supported in every evergreen engine). Steps are the classic 10 / 25 / 10 %
 * ladder and are clamped to the range where the multi-column layout stays
 * readable.
 */
export function applyZoom(action: "in" | "out" | "reset"): void {
  if (action === "reset") nativeZoom = 1;
  if (action === "in") nativeZoom = Math.min(3, nativeZoom + 0.1);
  if (action === "out") nativeZoom = Math.max(0.5, nativeZoom - 0.1);

  const bridge = typeof window === "undefined" ? undefined : window.archiveDesktop;
  if (bridge?.setZoom) {
    bridge.setZoom(nativeZoom);
    return;
  }
  if (typeof document !== "undefined") {
    document.documentElement.style.zoom =
      nativeZoom === 1 ? "" : String(nativeZoom);
  }
}

/**
 * Subscribes to the native application menu. Safe to call in any shell: with
 * no preload bridge present (browser tab, Capacitor) it is a no-op and the
 * in-app menubar keeps driving the bus directly.
 */
export function subscribeToNativeMenu(): () => void {
  wireNativeMenu();
  return () => {};
}
