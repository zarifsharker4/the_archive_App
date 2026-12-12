/**
 * Adaptive layout engine — detection half.
 *
 * One bundle ships to a phone, a tablet, a browser tab and three desktop
 * shells (Electron, Capacitor Android, Capacitor iOS). Before the first paint
 * this module works out *which* of those it is and stamps four attributes on
 * `<html>`; the stylesheet half in `src/index.css` and the components in
 * `src/components/archive/AppShell.tsx` key off them.
 *
 *   data-platform  ios | android | desktop | web   which shell we run in
 *   data-mode      mobile | tablet | desktop       which layout to show
 *   data-shell     native | browser                installed app vs. tab
 *   data-pointer   fine | coarse                   mouse vs. thumb
 *
 * Breakpoints are the same 768 / 1024 values Tailwind's `md` and `lg` use, so
 * a JS decision and a CSS decision at the same width can never disagree. Note
 * that media-query `rem` is the *initial* font size (16px) regardless of the
 * `html { font-size }` type scale this app applies — 64rem is always 1024px.
 *
 * The React half lives in `src/hooks/use-platform.ts`.
 */

export type PlatformId = "ios" | "android" | "desktop" | "web";
export type LayoutMode = "mobile" | "tablet" | "desktop";
export type ShellKind = "native" | "browser";
export type PointerKind = "fine" | "coarse";

export interface PlatformSnapshot {
  /** Which shell the bundle is running in. */
  platform: PlatformId;
  /** Which layout the viewport wants (matches Tailwind md/lg). */
  mode: LayoutMode;
  /** `native` = Capacitor/Electron binary, `browser` = a normal tab. */
  shell: ShellKind;
  /** Coarse = touch-first: every tap target must be thumb-sized. */
  pointer: PointerKind;
  /** Visual viewport width in CSS pixels. */
  width: number;
}

/** Below this width the app is a phone. Matches Tailwind `md`. */
export const MOBILE_BREAKPOINT = 768;
/** From here up the app is a desktop workspace. Matches Tailwind `lg`. */
export const DESKTOP_BREAKPOINT = 1024;

/** `window.Capacitor`, as injected by the Capacitor native bridge. */
interface CapacitorBridge {
  getPlatform(): string;
  isNativePlatform?(): boolean;
}

/**
 * `window.archiveDesktop`, injected by `electron/preload.cjs`. Kept in sync
 * with that file — every field here must exist there.
 */
export interface DesktopBridge {
  kind: "electron";
  versions: { app: string; electron: string; chrome: string; node: string };
  /** Subscribe to accelerators fired by the native application menu. */
  onMenuCommand(listener: (command: string) => void): () => void;
  /** Real Chromium zoom, only available inside the desktop shell. */
  setZoom(factor: number): void;
  /** Open an http(s) link in the OS browser instead of inside the shell. */
  openExternal(url: string): void;
}

declare global {
  interface Window {
    Capacitor?: CapacitorBridge;
    archiveDesktop?: DesktopBridge;
  }
  interface Navigator {
    /** iOS Safari / standalone PWA flag. */
    standalone?: boolean;
  }
}

/** Which layout a viewport width asks for. */
export function layoutModeFor(width: number): LayoutMode {
  if (width >= DESKTOP_BREAKPOINT) return "desktop";
  if (width >= MOBILE_BREAKPOINT) return "tablet";
  return "mobile";
}

/** The Capacitor platform id (`ios` / `android` / `web`), or null outside it. */
function readCapacitor(): string | null {
  if (typeof window === "undefined") return null;
  const bridge = window.Capacitor;
  if (!bridge || typeof bridge.getPlatform !== "function") return null;
  try {
    const platform = bridge.getPlatform();
    return typeof platform === "string" && platform ? platform : null;
  } catch {
    return null;
  }
}

/** True when running inside the packaged Electron desktop shell. */
export function isElectron(): boolean {
  if (typeof window === "undefined") return false;
  if (window.archiveDesktop?.kind === "electron") return true;
  return /electron/i.test(navigator.userAgent);
}

/** The shell class we are running in, or null when detection fails. */
function shellPlatform(): PlatformId | null {
  const capacitor = readCapacitor();
  if (capacitor === "ios") return "ios";
  if (capacitor === "android") return "android";
  if (capacitor && capacitor !== "web") return "web";
  if (isElectron()) return "desktop";
  if (capacitor === "web") return "web";
  return null;
}

/** Installed (not a tab): native binary, installed PWA or iOS home screen. */
function isStandalone(): boolean {
  if (typeof window === "undefined") return false;
  if (readCapacitor() && readCapacitor() !== "web") return true;
  if (isElectron()) return true;
  try {
    if (window.matchMedia("(display-mode: standalone)").matches) return true;
    if (window.matchMedia("(display-mode: window-controls-overlay)").matches)
      return true;
  } catch {
    /* matchMedia is always present in supported engines; be defensive anyway */
  }
  return navigator.standalone === true;
}

/** Everything the layout needs to know about the current surface. */
export function detectPlatform(): PlatformSnapshot {
  const width =
    typeof window === "undefined" ? DESKTOP_BREAKPOINT : window.innerWidth;
  const finePointer =
    typeof window !== "undefined" &&
    window.matchMedia("(pointer: fine)").matches;
  const platform = shellPlatform();
  const native = isStandalone();

  return {
    platform: platform ?? "web",
    mode: layoutModeFor(width),
    shell: native ? "native" : "browser",
    pointer: finePointer ? "fine" : "coarse",
    width,
  };
}

/** Stamps the snapshot onto `<html>` so CSS can react without waiting on JS. */
export function applyPlatformAttributes(snapshot: PlatformSnapshot): void {
  if (typeof document === "undefined") return;
  const root = document.documentElement;
  root.dataset.platform = snapshot.platform;
  root.dataset.mode = snapshot.mode;
  root.dataset.shell = snapshot.shell;
  root.dataset.pointer = snapshot.pointer;
}

/**
 * Build-time ad fallbacks.
 *
 * `src/lib/adManager.ts` merges these into the saved Master Controls row with
 * `mergeAdEnv`: a value saved in Master Controls always wins, and these only
 * fill the fields the owner left blank. This is the only place the app reads
 * `VITE_AD*` values, which keeps `adManager.ts` importable by the Convex
 * backend (where `import.meta.env` does not exist).
 */
export function readAdEnv(): import("./adManager").AdEnv {
  const env = import.meta.env as Record<string, string | undefined>;
  return {
    adsenseClient: env.VITE_ADSENSE_CLIENT_ID,
    adsenseSlotBanner: env.VITE_ADSENSE_SLOT_BANNER,
    adsenseSlotManifesto: env.VITE_ADSENSE_SLOT_MANIFESTO,
    adsenseSlotVideoExport: env.VITE_ADSENSE_SLOT_VIDEO_EXPORT,
    adsenseSlotFileVault: env.VITE_ADSENSE_SLOT_FILE_VAULT,
    adsenseSlot: env.VITE_ADSENSE_SLOT,
    admobBannerId: env.VITE_ADMOB_BANNER_ID,
    admobInterstitialId: env.VITE_ADMOB_INTERSTITIAL_ID,
    customScriptUrl: env.VITE_CUSTOM_AD_SCRIPT_URL,
  };
}

/**
 * Stamps the attributes synchronously at module load (see `src/main.tsx`) so
 * the very first paint already has them, then keeps them current as the window
 * is resized, rotated or moved between displays. Returns an unsubscribe fn.
 *
 * Nothing here throws: on an engine without `matchMedia` the attributes are
 * simply written once and never updated, which is still better than no
 * detection at all.
 */
export function initPlatformSync(): () => void {
  if (typeof window === "undefined") return () => {};
  applyPlatformAttributes(detectPlatform());

  let frame = 0;
  const update = () => {
    cancelAnimationFrame(frame);
    frame = requestAnimationFrame(() => applyPlatformAttributes(detectPlatform()));
  };

  const listeners: Array<[string, () => void]> = [];
  const watch = (query: string) => {
    try {
      const mql = window.matchMedia(query);
      mql.addEventListener("change", update);
      listeners.push([query, update]);
    } catch {
      /* unsupported query — skip it */
    }
  };

  watch(`(min-width: ${MOBILE_BREAKPOINT}px)`);
  watch(`(min-width: ${DESKTOP_BREAKPOINT}px)`);
  watch("(pointer: fine)");
  watch("(display-mode: standalone)");
  window.addEventListener("orientationchange", update);

  return () => {
    cancelAnimationFrame(frame);
    window.removeEventListener("orientationchange", update);
    for (const [query, handler] of listeners) {
      try {
        window.matchMedia(query).removeEventListener("change", handler);
      } catch {
        /* already detached */
      }
    }
  };
}
