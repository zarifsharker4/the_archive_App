import { App as CapacitorApp } from "@capacitor/app";

/**
 * Native-shell glue: everything that only makes sense once the bundle is
 * running inside a packaged binary (APK / IPA), plus the app identity used by
 * the About dialog in every shell.
 *
 * All of it degrades to a no-op in a browser tab — Capacitor's plugins reject
 * when no native implementation is installed, so every call is guarded.
 */
export interface AppInfo {
  name: string;
  version: string;
  build: string;
  /** `capacitor` | `electron` | `web` — which shell reported this. */
  source: "capacitor" | "electron" | "web";
}

const WEB_INFO: AppInfo = {
  name: "The Archive",
  version: "—",
  build: "web",
  source: "web",
};

/** True only when a real Capacitor native platform is underneath us. */
function isCapacitorNative(): boolean {
  try {
    return window.Capacitor?.isNativePlatform?.() === true;
  } catch {
    return false;
  }
}

/** Identity of the running build, resolved once per call site. */
export async function getAppInfo(): Promise<AppInfo> {
  const desktop = window.archiveDesktop;
  if (desktop?.versions) {
    return {
      name: "The Archive",
      version: desktop.versions.app || desktop.versions.electron,
      build: `electron ${desktop.versions.electron}`,
      source: "electron",
    };
  }
  if (isCapacitorNative()) {
    try {
      const info = await CapacitorApp.getInfo();
      return {
        name: info.name || "The Archive",
        version: info.version || "—",
        build: String(info.build ?? "native"),
        source: "capacitor",
      };
    } catch {
      /* plugin missing — fall through to the web identity */
    }
  }
  return WEB_INFO;
}

/** Any Radix surface that the hardware back button should dismiss first. */
function openOverlay(): Element | null {
  if (typeof document === "undefined") return null;
  return document.querySelector(
    '[role="dialog"][data-state="open"],' +
      '[role="alertdialog"][data-state="open"],' +
      '[role="menu"][data-state="open"],' +
      '[role="listbox"][data-state="open"],' +
      '[role="popover"][data-state="open"]',
  );
}

/**
 * Closes the topmost overlay by replaying the keystroke every Radix component
 * already listens for. Returns false when nothing is open.
 */
function dismissOverlay(): boolean {
  const overlay = openOverlay();
  if (!overlay) return false;
  document.dispatchEvent(
    new KeyboardEvent("keydown", { key: "Escape", bubbles: true }),
  );
  return true;
}

/**
 * Android hardware / gesture back button.
 *
 * Without this the platform default is "leave the app" on every screen, which
 * is wrong the moment a dialog, drawer or menu is open. The order is the one
 * users expect from a native app:
 *
 *   1. close whatever overlay is open,
 *   2. otherwise step back through the app's own history,
 *   3. only then leave — exactly once, on the first route.
 *
 * The listener lives for the lifetime of the page, so it is never registered
 * twice. Returns an unsubscribe function (Capacitor's `addListener` result).
 */
export function installNativeBackHandler(): () => void {
  if (!isCapacitorNative()) return () => {};

  let remove: (() => Promise<void>) | null = null;
  let disposed = false;

  void CapacitorApp.addListener("backButton", ({ canGoBack }) => {
    if (disposed) return;
    if (dismissOverlay()) return;
    if (canGoBack) {
      window.history.back();
      return;
    }
    // Deep links can leave the webview with no back entry but the document
    // still knows a previous URL — honour it before exiting.
    if (window.history.length > 1) {
      window.history.back();
      return;
    }
    void CapacitorApp.exitApp();
  })
    .then((handle) => {
      if (disposed) {
        void handle.remove();
        return;
      }
      remove = () => handle.remove();
    })
    .catch(() => {
      /* not a native platform after all */
    });

  return () => {
    disposed = true;
    void remove?.();
  };
}

/**
 * Installs every native-shell behaviour exactly once. Called from
 * `src/main.tsx` at module scope, before React mounts, so the first hardware
 * back press is already handled.
 */
export function installNativeShell(): () => void {
  const stopBack = installNativeBackHandler();
  return () => stopBack();
}
