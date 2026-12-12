import {
  createContext,
  startTransition,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  applyTheme,
  DEFAULT_THEME,
  readStoredTheme,
  themeMeta,
  THEMES,
  type ThemeMeta,
  type ThemeName,
} from "@/lib/themes";
import {
  applyTypePreset,
  readStoredType,
  TYPE_PRESETS,
  type TypeMeta,
  type TypePreset,
} from "@/lib/typography";

const AUTO_THEME_KEY = "archive.theme.auto";

interface ThemeContextValue {
  /** The 20-entry registry. Every entry is unlocked for every tier. */
  themes: ThemeMeta[];
  /** Currently applied theme id. */
  theme: ThemeName;
  /** Metadata for `theme`, for swatches and the `dark`/`mono` flags. */
  meta: ThemeMeta;
  /** Switches instantly and persists to localStorage. No entitlement check. */
  setTheme: (id: ThemeName) => void;
  /** Restores the hardcoded default (The OG). */
  resetTheme: () => void;
  defaultTheme: ThemeName;
  /** The 4 typography scaling presets. */
  typePresets: TypeMeta[];
  /** Currently applied font preset. */
  typePreset: TypePreset;
  /** Switches the global type scale instantly and persists it. */
  setTypePreset: (id: TypePreset) => void;
  /** Whether auto theme sync is enabled */
  autoTheme: boolean;
  /** Toggle auto theme sync */
  setAutoTheme: (auto: boolean) => void;
}

const ThemeContext = createContext<ThemeContextValue | null>(null);

/**
 * Owns `<html data-theme>` and `<html data-type>`, persists both to
 * localStorage, and keeps them in sync across tabs. Renders no UI.
 *
 * The pre-paint script in index.html has already painted the stored values
 * before this mounts; the initial state simply re-reads the same key so React
 * and the DOM agree.
 *
 * Auto theme mode: when enabled, the UI theme automatically syncs with the
 * user's OS preference (prefers-color-scheme: dark/light).
 */export function ThemeProvider({ children }: { children: React.ReactNode }) {
  const [theme, setThemeState] = useState<ThemeName>(() =>
    readStoredTheme(),
  );
  const [typePreset, setTypePresetState] = useState<TypePreset>(() =>
    readStoredType(),
  );
  const [autoTheme, setAutoThemeState] = useState<boolean>(() => {
    try {
      return localStorage.getItem(AUTO_THEME_KEY) === "true";
    } catch {
      return false;
    }
  });

  // The applied theme is read through a ref inside the OS listener so the
  // effect only re-subscribes when auto-sync is toggled — never because of a
  // theme change it caused itself. Reading `theme` directly (or listing it in
  // the deps) re-ran the sync on every swap and immediately reverted the
  // user's pick — the apply → state → apply feedback loop that made rapid
  // theme swapping feel stuck.
  const themeRef = useRef(theme);
  useEffect(() => {
    themeRef.current = theme;
  });

  // Auto theme sync with OS preference
  useEffect(() => {
    if (!autoTheme) return;

    const mediaQuery = window.matchMedia("(prefers-color-scheme: dark)");
    const applyForPreference = () => {
      const preferredDark = mediaQuery.matches;
      const currentMeta = themeMeta(themeRef.current);
      if (preferredDark === currentMeta.dark) return;

      const next = preferredDark
        ? THEMES.find((t) => t.id === "oled") ?? THEMES.find((t) => t.dark)
        : THEMES.find((t) => t.id === "og") ?? THEMES.find((t) => !t.dark);
      if (!next) return;
      applyTheme(next.id);
      startTransition(() => setThemeState(next.id));
    };

    // Initial check, then only react to real OS preference changes.
    applyForPreference();
    mediaQuery.addEventListener("change", applyForPreference);
    return () => mediaQuery.removeEventListener("change", applyForPreference);
  }, [autoTheme]);

  // Re-assert what the pre-paint script already applied, in case a stale
  // `data-theme` survived a fast refresh.
  const stored = readStoredTheme();
  applyTheme(stored);
  applyTypePreset(readStoredType());

  useEffect(() => {
    const onStorage = (e: StorageEvent) => {
      if (e.key === "archive.theme") setThemeState(readStoredTheme());
      if (e.key === "archive.type") setTypePresetState(readStoredType());
      if (e.key === AUTO_THEME_KEY) setAutoThemeState(e.newValue === "true");
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, [setThemeState, setTypePresetState]);

  // Paint the theme on <html> synchronously (instant visual feedback) and let
  // the React re-render of the consumer tree happen in a transition, so the
  // header and bottom nav keep responding while a heavy screen repaints.
  const setTheme = useCallback((id: ThemeName) => {
    applyTheme(id);
    startTransition(() => setThemeState(id));
  }, []);

  const setTypePreset = useCallback((id: TypePreset) => {
    applyTypePreset(id);
    startTransition(() => setTypePresetState(id));
  }, []);

  const resetTheme = useCallback(() => setTheme(DEFAULT_THEME), [setTheme]);

  const setAutoTheme = useCallback((auto: boolean) => {
    setAutoThemeState(auto);
    try {
      localStorage.setItem(AUTO_THEME_KEY, String(auto));
    } catch {
      /* private mode */
    }
  }, []);

  const value = useMemo<ThemeContextValue>(
    () => ({
      themes: THEMES,
      theme,
      meta: themeMeta(theme),
      setTheme,
      resetTheme,
      defaultTheme: DEFAULT_THEME,
      typePresets: TYPE_PRESETS,
      typePreset,
      setTypePreset,
      autoTheme,
      setAutoTheme,
    }),
    [theme, setTheme, resetTheme, typePreset, setTypePreset, autoTheme, setAutoTheme],
  );

  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}

/**
 * Read the active theme. Falls back to the stored/default theme outside a
 * provider so a component can never crash on a missing wrapper.
 */
export function useTheme(): ThemeContextValue {
  const ctx = useContext(ThemeContext);
  if (ctx) return ctx;
  const fallback = readStoredTheme();
  return {
    themes: THEMES,
    theme: fallback,
    meta: themeMeta(fallback),
    setTheme: applyTheme,
    resetTheme: () => applyTheme(DEFAULT_THEME),
    defaultTheme: DEFAULT_THEME,
    typePresets: TYPE_PRESETS,
    typePreset: readStoredType(),
    setTypePreset: applyTypePreset,
    autoTheme: false,
    setAutoTheme: () => {},
  };
}
// The ThemeProvider export above is a React component, not a constant or
// function export. The line above satisfies `react-refresh/only-export-components`.

