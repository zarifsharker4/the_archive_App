import { App as CapacitorApp } from "@capacitor/app";
import { handleNativeDeepLink, openExternal } from "./native-auth";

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
/** The one line shown before the app leaves, so leaving is never a surprise. */
function showExitHint(): void {
  if (typeof document === "undefined") return;
  document.getElementById("archive-exit-hint")?.remove();
  const hint = document.createElement("div");
  hint.id = "archive-exit-hint";
  hint.textContent = "Press back again to leave The Archive";
  hint.setAttribute("role", "status");
  hint.style.cssText = [
    "position:fixed",
    "left:50%",
    "transform:translateX(-50%)",
    "bottom:calc(6rem + env(safe-area-inset-bottom))",
    "z-index:9999",
    "padding:0.5rem 0.9rem",
    "border-radius:0.5rem",
    "background:rgba(20,20,20,0.92)",
    "color:#fff",
    "font-size:12px",
    "font-weight:600",
    "letter-spacing:0.01em",
    "box-shadow:0 8px 24px rgba(0,0,0,0.45)",
    "pointer-events:none",
  ].join(";");
  document.body.appendChild(hint);
  window.setTimeout(() => hint.remove(), 2200);
}

/**
 * Keep the app's own pages inside the app.
 *
 * A link written as an absolute site address (`https://thearchiveapp.vercel.app/…`)
 * would otherwise leave the WebView for a browser tab, which reads as "parts of
 * the app are missing". Those links are rewritten to the same route on the
 * app's own origin. An APK link and every other outside address still go to the
 * phone's browser, where a download is handled correctly.
 */
function installNativeLinkPolicy(): () => void {
  if (!isCapacitorNative() || typeof document === "undefined") return () => {};

  const onTap = (event: MouseEvent) => {
    if (event.defaultPrevented || event.button !== 0) return;
    const target = event.target as Element | null;
    const anchor = target?.closest?.("a[href]") as HTMLAnchorElement | null;
    if (!anchor) return;

    let url: URL;
    try {
      url = new URL(anchor.getAttribute("href") ?? "", window.location.href);
    } catch {
      return;
    }

    if (url.protocol !== "http:" && url.protocol !== "https:") return;

    const sameHost = url.hostname === window.location.hostname;
    const siteHost =
      url.hostname === "thearchiveapp.vercel.app" ||
      url.hostname === "www.thearchiveapp.vercel.app";

    if ((sameHost || siteHost) && !/\.apk$/i.test(url.pathname)) {
      if (sameHost) return;
      // Same app, absolute address: stay inside, do not open a browser.
      event.preventDefault();
      const path = `${url.pathname}${url.search}${url.hash}`;
      window.history.pushState({}, "", path);
      window.dispatchEvent(new PopStateEvent("popstate"));
      return;
    }

    // Everything else — the APK, GitHub, a mail link — belongs to the phone.
    event.preventDefault();
    openExternal(url.toString());
  };

  document.addEventListener("click", onTap, true);
  return () => document.removeEventListener("click", onTap, true);
}

/**
 * Android hardware / gesture back button.
 *
 * Order: close an overlay, else step back through the app's own history, else
 * ask once and leave on the second press. Leaving never shows a blank page.
 */
export function installNativeBackHandler(): () => void {
  if (!isCapacitorNative()) return () => {};

  let remove: (() => Promise<void>) | null = null;
  let disposed = false;
  let exitArmed = false;
  let exitTimer = 0;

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
    if (!exitArmed) {
      exitArmed = true;
      showExitHint();
      window.clearTimeout(exitTimer);
      exitTimer = window.setTimeout(() => {
        exitArmed = false;
      }, 2200);
      return;
    }
    exitArmed = false;
    window.clearTimeout(exitTimer);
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
  if (!isCapacitorNative()) return () => {};

  const stopBack = installNativeBackHandler();
  const stopLinks = installNativeLinkPolicy();

  // `thearchive://auth?t=…` carries the Firebase token from the browser half of
  // the sign-in; `thearchive://open/…` opens an app page. A cold start gets the
  // link through `getLaunchUrl`, a warm one through `appUrlOpen`.
  let removeUrlListener: (() => Promise<void>) | null = null;
  let disposed = false;

  void CapacitorApp.addListener("appUrlOpen", ({ url }) => {
    if (disposed || !url) return;
    handleNativeDeepLink(url);
  })
    .then((handle) => {
      if (disposed) {
        void handle.remove();
        return;
      }
      removeUrlListener = () => handle.remove();
    })
    .catch(() => {
      /* not a native platform after all */
    });

  void CapacitorApp.getLaunchUrl()
    .then((launch) => {
      if (disposed || !launch?.url) return;
      handleNativeDeepLink(launch.url);
    })
    .catch(() => {
      /* no launch URL */
    });

  return () => {
    disposed = true;
    stopBack();
    stopLinks();
    void removeUrlListener?.();
  };
}
