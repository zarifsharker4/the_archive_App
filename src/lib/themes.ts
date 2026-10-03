/**
 * The Archive theme engine (Specification Section 1).
 *
 * Five high-fidelity themes, each a full set of CSS custom properties declared
 * in `src/index.css` under `[data-theme="<id>"]`. Selecting one injects the
 * variables instantly by setting `<html data-theme>`; the choice is persisted
 * to `localStorage["archive.theme"]`.
 *
 * "The OG" is the hardcoded fallback: an unauthenticated first-time visitor
 * always lands on it, before the app's JavaScript has even parsed — the
 * pre-paint script in index.html reads the same key and applies the same rule.
 */

export type ThemeName = "og" | "cyberpunk" | "oled" | "nordic" | "retro";

export interface ThemeMeta {
  id: ThemeName;
  label: string;
  tagline: string;
  /** Surface, accent, secondary — used to paint the preview card. */
  swatch: [string, string, string];
  dark: boolean;
  /** Retro Terminal renders UI copy in the mono face. */
  mono: boolean;
}

export const DEFAULT_THEME: ThemeName = "og";

export const THEMES: ThemeMeta[] = [
  {
    id: "og",
    label: "The OG",
    tagline: "Crisp white, high-contrast ink",
    swatch: ["#ffffff", "#18181b", "#e4e4e7"],
    dark: false,
    mono: false,
  },
  {
    id: "cyberpunk",
    label: "Cyberpunk Neon",
    tagline: "Cyan + electric purple on black",
    swatch: ["#000000", "#00f0ff", "#a855f7"],
    dark: true,
    mono: false,
  },
  {
    id: "oled",
    label: "Midnight OLED",
    tagline: "Pitch black, OLED power saving",
    swatch: ["#000000", "#5b8cff", "#121212"],
    dark: true,
    mono: false,
  },
  {
    id: "nordic",
    label: "Nordic Frost",
    tagline: "Icy pastels, low eye strain",
    swatch: ["#eef4f9", "#3f7ea8", "#c9dcea"],
    dark: false,
    mono: false,
  },
  {
    id: "retro",
    label: "Retro Terminal",
    tagline: "Matrix green on deep black",
    swatch: ["#000000", "#33ff66", "#0d1a0d"],
    dark: true,
    mono: true,
  },
];

export const STORAGE_KEY = "archive.theme";

export function isValidTheme(v: string): v is ThemeName {
  return THEMES.some((t) => t.id === v);
}

/** Read the persisted theme, falling back to "The OG". */
export function readStoredTheme(): ThemeName {
  try {
    const v = localStorage.getItem(STORAGE_KEY);
    if (v && isValidTheme(v)) return v;
  } catch {
    /* private mode */
  }
  return DEFAULT_THEME;
}

/** Inject a theme instantly and persist the choice. */
export function applyTheme(theme: ThemeName) {
  document.documentElement.dataset.theme = theme;
  const meta = THEMES.find((t) => t.id === theme);
  document.documentElement.classList.toggle("dark", meta?.dark ?? false);
  try {
    localStorage.setItem(STORAGE_KEY, theme);
  } catch {
    /* private mode */
  }
}

export const BASE = document.documentElement.dataset.theme ?? DEFAULT_THEME;

export function storedThemeBase(): string {
  return BASE;
}