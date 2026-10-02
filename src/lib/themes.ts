export type ThemeName =
  | "dark"
  | "darker"
  | "darkest"
  | "og"
  | "cyberpunk"
  | "dimension-x"
  | "fromville";

export interface ThemeMeta {
  id: ThemeName;
  label: string;
  tagline: string;
  swatch: [string, string];
  dark: boolean;
}

export const THEMES: ThemeMeta[] = [
  {
    id: "dark",
    label: "Dark",
    tagline: "Balanced dark mode",
    swatch: ["#0b0d10", "#6ea8ff"],
    dark: true,
  },
  {
    id: "darker",
    label: "Darker",
    tagline: "High-contrast black",
    swatch: ["#000000", "#e2e8f0"],
    dark: true,
  },
  {
    id: "darkest",
    label: "Darkest",
    tagline: "Pure OLED #000000",
    swatch: ["#000000", "#22d3ee"],
    dark: true,
  },
  {
    id: "og",
    label: "The OG",
    tagline: "Minimalist clean white",
    swatch: ["#fafafa", "#18181b"],
    dark: false,
  },
  {
    id: "cyberpunk",
    label: "Cyberpunk Neon",
    tagline: "Cyan + hot pink, pure OLED",
    swatch: ["#000000", "#00f0ff"],
    dark: true,
  },
  {
    id: "dimension-x",
    label: "Dimension X",
    tagline: "Red-mist horror UI",
    swatch: ["#0a0203", "#ff1e2d"],
    dark: true,
  },
  {
    id: "fromville",
    label: "Fromville",
    tagline: "Cold night, amber fog",
    swatch: ["#060a0c", "#e8a13d"],
    dark: true,
  },
];

const STORAGE_KEY = "archive.theme";
const BASE = document.documentElement.dataset.theme ?? "cyberpunk";

export function readStoredTheme(): ThemeName {
  try {
    const v = localStorage.getItem(STORAGE_KEY);
    if (v && THEMES.some((t) => t.id === v)) return v as ThemeName;
  } catch {
    /* private mode */
  }
  return "cyberpunk";
}

export function applyTheme(theme: ThemeName) {
  document.documentElement.dataset.theme = theme;
  document.documentElement.classList.toggle("dark", theme !== "og");
  try {
    localStorage.setItem(STORAGE_KEY, theme);
  } catch {
    /* private mode */
  }
}

export function storedThemeBase(): string {
  return BASE;
}

export function isValidTheme(v: string): v is ThemeName {
  return THEMES.some((t) => t.id === v);
}
