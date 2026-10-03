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
}

const ThemeContext = createContext<ThemeContextValue | null>(null);

/**
 * Owns `<html data-theme>` and `<html data-type>`, persists both to
 * localStorage, and keeps them in sync across tabs. Renders no UI.
 *
 * The pre-paint script in index.html has already painted the stored values
 * before this mounts; the initial state simply re-reads the same key so React
 * and the DOM agree.
 */
export function ThemeProvider({ children }: { children: React.ReactNode }) {
  const [theme, setThemeState] = useState<ThemeName>(() =>
    readStoredTheme(),
  );
  const [typePreset, setTypePresetState] = useState<TypePreset>(() =>
    readStoredType(),
  );

  useEffect(() => {
    applyTheme(readStoredTheme());
    applyTypePreset(readStoredType());

    const onStorage = (e: StorageEvent) => {
      if (e.key === "archive.theme") setThemeState(readStoredTheme());
      if (e.key === "archive.type") setTypePresetState(readStoredType());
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
    }),
    [theme, setTheme, resetTheme, typePreset, setTypePreset],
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
  };
}