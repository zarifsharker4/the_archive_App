import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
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
 */
export function ThemeProvider({ children }: { children: React.ReactNode }) {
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

  // Auto theme sync with OS preference
  useEffect(() => {
    if (!autoTheme) return;

    const mediaQuery = window.matchMedia("(prefers-color-scheme: dark)");
    const handleChange = () => {
      // Auto-switch between dark themes and light themes based on OS preference
      const preferredDark = mediaQuery.matches;
      const currentMeta = themeMeta(theme);

      // If current theme doesn't match the preference, suggest a theme that does
      if (preferredDark && !currentMeta.dark) {
        // Find a dark theme (prefer The OG dark variant or OLED)
        const darkTheme = THEMES.find(t => t.id === "oled") || THEMES.find(t => t.dark);
        if (darkTheme) {
          applyTheme(darkTheme.id);
          setThemeState(darkTheme.id);
        }
      } else if (!preferredDark && currentMeta.dark) {
        // Find a light theme (prefer The OG)
        const lightTheme = THEMES.find(t => t.id === "og") || THEMES.find(t => !t.dark);
        if (lightTheme) {
          applyTheme(lightTheme.id);
          setThemeState(lightTheme.id);
        }
      }
    };

    // Initial check
    handleChange();

    mediaQuery.addEventListener("change", handleChange);
    return () => mediaQuery.removeEventListener("change", handleChange);
  }, [autoTheme, theme]);

  useEffect(() => {
    applyTheme(readStoredTheme());
    applyTypePreset(readStoredType());

    const onStorage = (e: StorageEvent) => {
      if (e.key === "archive.theme") setThemeState(readStoredTheme());
      if (e.key === "archive.type") setTypePresetState(readStoredType());
      if (e.key === AUTO_THEME_KEY) setAutoThemeState(e.newValue === "true");
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, []);

  const setTheme = useCallback((id: ThemeName) => {
    applyTheme(id);
    setThemeState(id);
  }, []);

  const setTypePreset = useCallback((id: TypePreset) => {
    applyTypePreset(id);
    setTypePresetState(id);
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