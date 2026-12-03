/**
 * The Archive theme registry.
 *
 * Thirty fully-unlocked themes. Theme selection is a core UX feature: there is
 * no `pro`/`locked` field on this registry by design, and the Themes tab renders
 * every entry with the same markup — Free, Pro and Owner all see the same
 * gallery. (Access control lives in one place, `applyTheme`, which validates
 * against this list and therefore cannot reject anyone.)
 *
 * Each id has a full set of CSS custom properties declared in `src/index.css`
 * under `[data-theme="<id>"]`. Selecting one injects the variables instantly by
 * setting `<html data-theme>`; the choice is persisted to
 * `localStorage["archive.theme"]`.
 *
 * "The OG" is the hardcoded fallback: a new session with no stored preference
 * always lands on it, before the app's JavaScript has even parsed — the
 * pre-paint script in index.html reads the same key and applies the same rule.
 */

export type ThemeName =
  | "og"
  | "dimension-x"
  | "fromville"
  | "winden"
  | "cyberpunk"
  | "oled"
  | "nordic"
  | "retro"
  | "matrix"
  | "dracula"
  | "starcourt-neon-85"
  | "synthwave"
  | "monochrome"
  | "tokyo"
  | "solarized"
  | "emerald"
  | "ocean"
  | "royal"
  | "volcano"
  | "nordic-light"
  | "paper"
  // ═══ Upside Down expansion (themes 22–30) ═══
  | "vecnas-curse"
  | "mind-flayer"
  | "hawkins-lab-83"
  | "hellfire-bats"
  | "upside-down-fog"
  | "skull-rock"
  | "dragons-tavern"
  | "elevens-bleed"
  | "christmas-lights"
  // ═══ Experience UIs (themes 31–40): one dedicated default per UI ═══
  | "cloud-static"
  | "velvet-reverie"
  | "fluorescent-liminal"
  | "threshold-tape"
  | "obsidian-grimoire"
  | "crimson-citadel"
  | "sunlit-sanctum"
  | "celestial-dew"
  | "right-side-up"
  | "upside-down-ui";

/** Gallery filter buckets. Not an access tier — purely a way to scan 20 cards. */
export type ThemeGroup = "light" | "dark" | "terminal";

export interface ThemeMeta {
  id: ThemeName;
  label: string;
  tagline: string;
  /** Surface, accent, secondary — used to paint the preview card. */
  swatch: [string, string, string];
  dark: boolean;
  /** Terminal themes render UI copy in the mono face. */
  mono: boolean;
  group: ThemeGroup;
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
    group: "light",
  },
  {
    id: "dimension-x",
    label: "Stranger Things: Dimension X",
    tagline: "Crimson on void black, eerie upside-down glow",
    swatch: ["#05060a", "#ff2d3f", "#b91c2a"],
    dark: true,
    mono: false,
    group: "dark",
  },
  {
    id: "fromville",
    label: "FROM: Colony House",
    tagline: "Forest green, rust wood, talisman gold",
    swatch: ["#0b120d", "#d4a373", "#1e2a1c"],
    dark: true,
    mono: false,
    group: "dark",
  },
  {
    id: "winden",
    label: "Dark: Winden Cave",
    tagline: "Rain-slicked slate, neon yellow temporal glow",
    swatch: ["#08090b", "#f5e625", "#3a4149"],
    dark: true,
    mono: false,
    group: "dark",
  },
  {
    id: "cyberpunk",
    label: "Cyberpunk Neon",
    tagline: "Electric cyan + magenta on ambient black",
    swatch: ["#000000", "#00f0ff", "#ff007a"],
    dark: true,
    mono: false,
    group: "dark",
  },
  {
    id: "oled",
    label: "Midnight OLED",
    tagline: "Pure #000 black, OLED power saving",
    swatch: ["#000000", "#5b8cff", "#121212"],
    dark: true,
    mono: false,
    group: "dark",
  },
  {
    id: "nordic",
    label: "Nordic Frost",
    tagline: "Icy pastels, low eye strain",
    swatch: ["#eef4f9", "#3f7ea8", "#c9dcea"],
    dark: false,
    mono: false,
    group: "light",
  },
  {
    id: "retro",
    label: "Retro Terminal",
    tagline: "Matrix green on deep terminal black",
    swatch: ["#000000", "#33ff66", "#0a2412"],
    dark: true,
    mono: true,
    group: "terminal",
  },
  {
    id: "matrix",
    label: "Hacker Matrix",
    tagline: "Phosphor green, code matrix, scanlines",
    swatch: ["#000000", "#00ff41", "#00260c"],
    dark: true,
    mono: true,
    group: "terminal",
  },
  {
    id: "dracula",
    label: "Dracula Blood",
    tagline: "Purple-black base, sharp crimson",
    swatch: ["#14141f", "#bd93f9", "#ff5555"],
    dark: true,
    mono: false,
    group: "dark",
  },
  {
    id: "synthwave",
    label: "Synthwave 80s",
    tagline: "Sunset orange, deep violet arcade",
    swatch: ["#150a2e", "#ff6b35", "#ff2079"],
    dark: true,
    mono: false,
    group: "dark",
  },
  {
    id: "monochrome",
    label: "Monochrome Stealth",
    tagline: "Grayscale and charcoal, ultra-sleek",
    swatch: ["#16181a", "#e8e8e8", "#2c2f33"],
    dark: true,
    mono: false,
    group: "dark",
  },
  {
    id: "tokyo",
    label: "Tokyo Midnight",
    tagline: "Electric blue, neon purple streetlights",
    swatch: ["#1a1b26", "#7aa2f7", "#bb9af7"],
    dark: true,
    mono: false,
    group: "dark",
  },
  {
    id: "solarized",
    label: "Solarized Dark",
    tagline: "Precision teal + warm amber, IDE tones",
    swatch: ["#002b36", "#2aa198", "#b58900"],
    dark: true,
    mono: false,
    group: "dark",
  },
  {
    id: "emerald",
    label: "Emerald Vault",
    tagline: "Dark slate, glowing emerald borders",
    swatch: ["#0b1214", "#10b981", "#1d2d2f"],
    dark: true,
    mono: false,
    group: "dark",
  },
  {
    id: "ocean",
    label: "Deep Ocean",
    tagline: "Abyss navy, aquamarine + coral",
    swatch: ["#04182b", "#22d3ee", "#fb7185"],
    dark: true,
    mono: false,
    group: "dark",
  },
  {
    id: "royal",
    label: "Royal Gold",
    tagline: "Obsidian black, champagne gold",
    swatch: ["#0b0b0d", "#d4af37", "#252115"],
    dark: true,
    mono: false,
    group: "dark",
  },
  {
    id: "volcano",
    label: "Volcano Magma",
    tagline: "Molten lava orange on burnt charcoal",
    swatch: ["#140d0b", "#ff6b1a", "#3d241b"],
    dark: true,
    mono: false,
    group: "dark",
  },
  {
    id: "nordic-light",
    label: "Nordic Light",
    tagline: "Scandinavian off-white, soft pastel blue",
    swatch: ["#fafaf7", "#5b87a8", "#dde5e9"],
    dark: false,
    mono: false,
    group: "light",
  },
  {
    id: "paper",
    label: "Paper Ink",
    tagline: "Warm parchment, retro typewriter ink",
    swatch: ["#f4ecd8", "#8b5e34", "#d4c4a4"],
    dark: false,
    mono: false,
    group: "light",
  },
  {
    id: "starcourt-neon-85",
    label: "Starcourt Neon '85",
    tagline: "Pink + gold skyline, 1985 prom night glow",
    swatch: ["#0b0308", "#ff2d63", "#ffd700"],
    dark: true,
    mono: false,
    group: "dark",
  },
  {
    id: "vecnas-curse",
    label: "Vecna's Curse",
    tagline: "Blood-red lightning on curse black, pulsing crimson",
    swatch: ["#070203", "#b80f24", "#3d0a13"],
    dark: true,
    mono: false,
    group: "dark",
  },
  {
    id: "mind-flayer",
    label: "Mind Flayer Shadows",
    tagline: "Shadow-violet tendrils over endless void",
    swatch: ["#06040c", "#7c3aed", "#1d1030"],
    dark: true,
    mono: false,
    group: "dark",
  },
  {
    id: "hawkins-lab-83",
    label: "Hawkins Lab '83",
    tagline: "Institutional teal, fluorescent glow, top secret",
    swatch: ["#07130f", "#3ba99c", "#123f38"],
    dark: true,
    mono: false,
    group: "dark",
  },
  {
    id: "hellfire-bats",
    label: "Hellfire Bats",
    tagline: "Hellfire purple, demonic bat swarm, campaign night",
    swatch: ["#0a0511", "#c084fc", "#34062b"],
    dark: true,
    mono: false,
    group: "dark",
  },
  {
    id: "upside-down-fog",
    label: "Upside Down Fog",
    tagline: "Dead navy haze, drifting spores, cold decay",
    swatch: ["#04080d", "#86b7d1", "#12202b"],
    dark: true,
    mono: false,
    group: "dark",
  },
  {
    id: "skull-rock",
    label: "Skull Rock",
    tagline: "Amber canyon dusk, ochre stone, expedition glow",
    swatch: ["#0d0806", "#d8863b", "#342010"],
    dark: true,
    mono: false,
    group: "dark",
  },
  {
    id: "dragons-tavern",
    label: "Dragon's Tavern",
    tagline: "Player-table ember, candle gold, dark wood",
    swatch: ["#0f0906", "#e0b14e", "#571f17"],
    dark: true,
    mono: false,
    group: "dark",
  },
  {
    id: "elevens-bleed",
    label: "Eleven's Nosebleed",
    tagline: "Psychic strain, pale pink on maroon-black",
    swatch: ["#060404", "#ff9db4", "#3a0d16"],
    dark: true,
    mono: false,
    group: "dark",
  },
  {
    id: "christmas-lights",
    label: "Christmas Lights",
    tagline: "Alphabet wall glow, bulb rainbow on wallpaper dark",
    swatch: ["#0a0d0e", "#ffe066", "#b1a6f5"],
    dark: true,
    mono: false,
    group: "dark",
  },
  {
    id: "cloud-static",
    label: "Cloud Static",
    tagline: "Pastel lavender and sky blue, drifting glass and soft static",
    swatch: ["#f3f1ff", "#8f8bd6", "#bcd9f7"],
    dark: false,
    mono: false,
    group: "light",
  },
  {
    id: "velvet-reverie",
    label: "Velvet Reverie",
    tagline: "Muted rose and periwinkle, velvety twilight calm",
    swatch: ["#17111f", "#d79bb4", "#8f9ede"],
    dark: true,
    mono: false,
    group: "dark",
  },
  {
    id: "fluorescent-liminal",
    label: "Fluorescent Liminal",
    tagline: "Faded retro yellow, fluorescent cream, quiet panels",
    swatch: ["#f6f1d9", "#8a7c3f", "#d9cf9c"],
    dark: false,
    mono: false,
    group: "light",
  },
  {
    id: "threshold-tape",
    label: "Threshold Tape",
    tagline: "Weathered beige plaster, marker accents, archive panels",
    swatch: ["#efe9dd", "#8a7355", "#c9b79a"],
    dark: false,
    mono: false,
    group: "light",
  },
  {
    id: "obsidian-grimoire",
    label: "Obsidian Grimoire",
    tagline: "Obsidian pages, antique gold, arcane high contrast",
    swatch: ["#0c0b10", "#c8a86a", "#211d27"],
    dark: true,
    mono: false,
    group: "dark",
  },
  {
    id: "crimson-citadel",
    label: "Crimson Citadel",
    tagline: "Iron black fortress walls, controlled crimson highlights",
    swatch: ["#090607", "#c8323f", "#2b0f14"],
    dark: true,
    mono: false,
    group: "dark",
  },
  {
    id: "sunlit-sanctum",
    label: "Sunlit Sanctum",
    tagline: "Warm ivory, sunlit gold, airy sanctuary spacing",
    swatch: ["#fdf8ee", "#a97b32", "#e8d9ba"],
    dark: false,
    mono: false,
    group: "light",
  },
  {
    id: "celestial-dew",
    label: "Celestial Dew",
    tagline: "Soft mint and pale pearl, dewy luminous clarity",
    swatch: ["#f2fbf7", "#3f9b82", "#cfece0"],
    dark: false,
    mono: false,
    group: "light",
  },
  {
    id: "right-side-up",
    label: "Right Side Up",
    tagline: "Grounded neutral structure, clear everyday hierarchy",
    swatch: ["#ffffff", "#2f3440", "#e6e8ec"],
    dark: false,
    mono: false,
    group: "light",
  },
  {
    id: "upside-down-ui",
    label: "Upside Down",
    tagline: "Inverted ash and deep crimson, atmospheric parallel glow",
    swatch: ["#07090c", "#c2182c", "#7f9bb0"],
    dark: true,
    mono: false,
    group: "dark",
  },
];

export const STORAGE_KEY = "archive.theme";

const VALID_IDS = new Set<string>(THEMES.map((t) => t.id));

export function isValidTheme(v: string): v is ThemeName {
  return VALID_IDS.has(v);
}

export function themeMeta(theme: ThemeName): ThemeMeta {
  return THEMES.find((t) => t.id === theme) ?? THEMES[0];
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

/**
 * Inject a theme instantly and persist the choice.
 *
 * Unconditional by design — every id in `THEMES` is unlocked for every tier, so
 * there is no entitlement check here and nothing to disable later.
 */
export function applyTheme(theme: ThemeName) {
  const meta = themeMeta(theme);
  const root = document.documentElement;
  root.dataset.theme = meta.id;
  root.classList.toggle("dark", meta.dark);
  try {
    localStorage.setItem(STORAGE_KEY, meta.id);
  } catch {
    /* private mode */
  }
  syncStatusBarColor();
}

/**
 * Keep the mobile status bar / browser chrome in step with the active theme.
 *
 * `index.html` ships a static `<meta name="theme-color" content="#000000">`, so
 * an OLED-black status bar used to sit above a light theme (Nordic, Paper) and
 * vice versa. Reading `--background` *after* `[data-theme]` is set returns the
 * newly applied palette, so this needs no per-theme colour table to drift out
 * of sync with `src/index.css`.
 */
export function syncStatusBarColor() {
  if (typeof document === "undefined") return;
  const tag = document.querySelector('meta[name="theme-color"]');
  if (!tag) return;
  const background = getComputedStyle(document.documentElement)
    .getPropertyValue("--background")
    .trim();
  if (background) tag.setAttribute("content", background);
}