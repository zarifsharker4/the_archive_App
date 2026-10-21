import * as React from "react";
import {
  detectPlatform,
  type LayoutMode,
  type PlatformSnapshot,
} from "@/lib/platform";
import {
  onMenuCommand,
  subscribeToNativeMenu,
  type MenuCommand,
} from "@/lib/native-bridge";

/**
 * Live view of the surface the app is on: shell (Capacitor / Electron /
 * browser), layout mode, pointer type and width. Re-renders on resize,
 * rotation, breakpoint crossings and display-mode changes.
 */
export function usePlatform(): PlatformSnapshot {
  const [snapshot, setSnapshot] = React.useState<PlatformSnapshot>(() =>
    detectPlatform(),
  );

  React.useEffect(() => {
    let frame = 0;
    const sync = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => setSnapshot(detectPlatform()));
    };

    const queries = [
      "(min-width: 768px)",
      "(min-width: 1024px)",
      "(pointer: fine)",
      "(display-mode: standalone)",
    ];
    const media: MediaQueryList[] = [];
    for (const query of queries) {
      try {
        const mql = window.matchMedia(query);
        mql.addEventListener("change", sync);
        media.push(mql);
      } catch {
        /* unsupported query — the resize listener still covers width */
      }
    }
    window.addEventListener("resize", sync);
    window.addEventListener("orientationchange", sync);
    sync();

    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("resize", sync);
      window.removeEventListener("orientationchange", sync);
      for (const mql of media) mql.removeEventListener("change", sync);
    };
  }, []);

  return snapshot;
}

/** Which layout the current viewport wants: mobile | tablet | desktop. */
export function useLayoutMode(): LayoutMode {
  return usePlatform().mode;
}

/** True once the viewport reaches the desktop workspace breakpoint (1024px). */
export function useIsDesktopLayout(): boolean {
  return useLayoutMode() === "desktop";
}

/** True inside a packaged binary (APK / IPA / desktop executable). */
export function useNativeShell(): boolean {
  return usePlatform().shell === "native";
}

type Handlers = Partial<Record<MenuCommand, () => void>>;

/**
 * Wires every desktop menu surface to one set of handlers.
 *
 * Subscribes to the command bus — which both the in-app top menu bar and
 * Electron's native application menu feed — and, when there is *no* native
 * menu to own them, additionally registers the keyboard accelerators itself.
 *
 * Splitting it this way is deliberate: inside Electron the accelerators live
 * in `electron/main.cjs` (so they work with focus in any window), and
 * registering the same ones in the renderer would fire every shortcut twice.
 *
 * Handlers are read through a ref, so a component can pass freshly-built
 * closures on every render without tearing down the listeners.
 */
export function useDesktopMenu(handlers: Handlers): void {
  const ref = React.useRef(handlers);

  React.useEffect(() => {
    ref.current = handlers;
  });

  React.useEffect(() => {
    subscribeToNativeMenu();
    return onMenuCommand((command) => ref.current[command]?.());
  }, []);

  React.useEffect(() => {
    if (typeof window === "undefined" || window.archiveDesktop) return;

    const run = (command: MenuCommand, event: KeyboardEvent) => {
      const handler = ref.current[command];
      if (!handler) return;
      event.preventDefault();
      handler();
    };

    const onKeyDown = (event: KeyboardEvent) => {
      // Never hijack a keystroke that belongs to an in-progress IME session.
      if (event.isComposing || event.defaultPrevented) return;

      const mod = event.metaKey || event.ctrlKey;
      const key = event.key.toLowerCase();

      if (event.key === "F5") return run("reload", event);
      if (!mod) return;

      // Ctrl/Cmd + Shift chords first — they share a base key with the plain
      // ones below (Ctrl+B vs Ctrl+Shift+B), and order decides which wins.
      if (event.shiftKey && key === "b") return run("toggle-chat", event);
      if (event.shiftKey) return;

      if (key === "n") return run("new-drop", event);
      if (key === "r") return run("reload", event);
      if (key === "=" || key === "+") return run("zoom-in", event);
      if (key === "-") return run("zoom-out", event);
      if (key === "0") return run("zoom-reset", event);
      if (key === "b") return run("toggle-rail", event);
      if (key === ",") return run("go-settings", event);
      if (key === "/" || key === "?") return run("shortcuts", event);

      if (key === "1") return run("go-dashboard", event);
      if (key === "2") return run("go-messages", event);
      if (key === "3") return run("go-reserve", event);
      if (key === "4") return run("go-community", event);
    };

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);
}
