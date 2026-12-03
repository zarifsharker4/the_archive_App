import type { ThemeName } from "@/lib/themes";

/**
 * The 10 experience UIs.
 *
 * Two default realities (Right Side Up / Upside Down) plus four themed
 * collections of two variants each — ten in total, grouped into five sections.
 * Each entry owns a **dedicated default theme** (a full palette in
 * `src/index.css`) and a **default background-music assignment**, both of which
 * a member may replace or reset at any time.
 *
 * The catalog is presentation metadata only. Nothing here grants access: every
 * UI is unlocked for every tier, exactly like the theme registry.
 */

export type UiSectionId =
  | "reality"
  | "backrooms"
  | "dreamcore"
  | "dark-fantasy"
  | "light-fantasy";

export interface UiSection {
  id: UiSectionId;
  label: string;
  /** One line describing the section's shared mood. */
  mood: string;
}

export const UI_SECTIONS: UiSection[] = [
  {
    id: "reality",
    label: "Upside / Stranger Things",
    mood: "The two default realities: grounded daylight and its inverted shadow.",
  },
  {
    id: "backrooms",
    label: "Backrooms",
    mood: "Liminal stillness — empty corridors, restricted thresholds.",
  },
  {
    id: "dreamcore",
    label: "Dreamcore",
    mood: "Hazy pastel surrealism and velvety twilight daydreams.",
  },
  {
    id: "dark-fantasy",
    label: "Dark Fantasy",
    mood: "Arcane obsidian scholarship and crimson fortress drama.",
  },
  {
    id: "light-fantasy",
    label: "Light Fantasy",
    mood: "Sunlit sanctuary and dewy celestial clarity.",
  },
];

export type UiId =
  | "right-side-up"
  | "upside-down"
  | "backrooms-fluorescent"
  | "backrooms-threshold"
  | "dreamcore-cloudstatic"
  | "dreamcore-velvet"
  | "darkfantasy-obsidian"
  | "darkfantasy-crimson"
  | "lightfantasy-sunlit"
  | "lightfantasy-celestial";

export interface UiDefinition {
  id: UiId;
  name: string;
  section: UiSectionId;
  /** The palette this UI falls back to — its dedicated default theme. */
  defaultTheme: ThemeName;
  /** Human label for the shipped default background-music assignment. */
  defaultTrack: string;
  /** The shipped file behind `defaultTrack`. */
  defaultTrackUrl: string;
  /** Short aesthetic note shown on the card. */
  aesthetic: string;
  /** Default volume (0–1) for this UI's background music. */
  defaultVolume: number;
  swatch: [string, string, string];
}

/** The ambient bed shipped in `public/audio` — every UI's stock assignment. */
export const SHIPPED_TRACK_URL = "/audio/ambient-drone.mp3";
export const SHIPPED_TRACK_LABEL = "Archive Ambient · Soft Static";

export const UIS: UiDefinition[] = [
  {
    id: "right-side-up",
    name: "Right Side Up",
    section: "reality",
    defaultTheme: "og",
    defaultTrack: SHIPPED_TRACK_LABEL,
    defaultTrackUrl: SHIPPED_TRACK_URL,
    aesthetic: "Normal, grounded, upright everyday reality.",
    defaultVolume: 0.35,
    swatch: ["#ffffff", "#18181b", "#e4e4e7"],
  },
  {
    id: "upside-down",
    name: "Upside Down",
    section: "reality",
    defaultTheme: "dimension-x",
    defaultTrack: SHIPPED_TRACK_LABEL,
    defaultTrackUrl: SHIPPED_TRACK_URL,
    aesthetic: "Inverted parallel dimension, atmospheric crimson glow.",
    defaultVolume: 0.3,
    swatch: ["#05060a", "#ff2d3f", "#b91c2a"],
  },
  {
    id: "backrooms-fluorescent",
    name: "Backrooms — Variant 1 · Fluorescent Liminal",
    section: "backrooms",
    defaultTheme: "backrooms-fluorescent",
    defaultTrack: SHIPPED_TRACK_LABEL,
    defaultTrackUrl: SHIPPED_TRACK_URL,
    aesthetic: "Faded retro yellow, fluorescent cream, quiet uncanny minimalism.",
    defaultVolume: 0.3,
    swatch: ["#f3edda", "#8a761f", "#d8cfa9"],
  },
  {
    id: "backrooms-threshold",
    name: "Backrooms — Variant 2 · Threshold Tape",
    section: "backrooms",
    defaultTheme: "backrooms-threshold",
    defaultTrack: SHIPPED_TRACK_LABEL,
    defaultTrackUrl: SHIPPED_TRACK_URL,
    aesthetic: "Weathered beige plaster, hazard-marker accents, suspended time.",
    defaultVolume: 0.3,
    swatch: ["#efe8dc", "#c2410c", "#8b7a5d"],
  },
  {
    id: "dreamcore-cloudstatic",
    name: "Dreamcore — Variant 1 · Cloud Static",
    section: "dreamcore",
    defaultTheme: "dreamcore-cloudstatic",
    defaultTrack: SHIPPED_TRACK_LABEL,
    defaultTrackUrl: SHIPPED_TRACK_URL,
    aesthetic: "Pastel lavender, sky blue, soft static haze.",
    defaultVolume: 0.4,
    swatch: ["#f1f2fc", "#8b7ff0", "#d7d8f0"],
  },
  {
    id: "dreamcore-velvet",
    name: "Dreamcore — Variant 2 · Velvet Reverie",
    section: "dreamcore",
    defaultTheme: "dreamcore-velvet",
    defaultTrack: SHIPPED_TRACK_LABEL,
    defaultTrackUrl: SHIPPED_TRACK_URL,
    aesthetic: "Muted rose and periwinkle over dusky violet velvet.",
    defaultVolume: 0.35,
    swatch: ["#1a1424", "#d8a7c4", "#3a2c4a"],
  },
  {
    id: "darkfantasy-obsidian",
    name: "Dark Fantasy — Variant 1 · Obsidian Grimoire",
    section: "dark-fantasy",
    defaultTheme: "darkfantasy-obsidian",
    defaultTrack: SHIPPED_TRACK_LABEL,
    defaultTrackUrl: SHIPPED_TRACK_URL,
    aesthetic: "Obsidian surfaces, antique gold, deep-focus reading cards.",
    defaultVolume: 0.3,
    swatch: ["#0b0b0f", "#d8b46a", "#2a2a33"],
  },
  {
    id: "darkfantasy-crimson",
    name: "Dark Fantasy — Variant 2 · Crimson Citadel",
    section: "dark-fantasy",
    defaultTheme: "darkfantasy-crimson",
    defaultTrack: SHIPPED_TRACK_LABEL,
    defaultTrackUrl: SHIPPED_TRACK_URL,
    aesthetic: "Pitch-iron bases, controlled crimson highlights, sharp framing.",
    defaultVolume: 0.3,
    swatch: ["#080506", "#d92b3f", "#33141a"],
  },
  {
    id: "lightfantasy-sunlit",
    name: "Light Fantasy — Variant 1 · Sunlit Sanctum",
    section: "light-fantasy",
    defaultTheme: "lightfantasy-sunlit",
    defaultTrack: SHIPPED_TRACK_LABEL,
    defaultTrackUrl: SHIPPED_TRACK_URL,
    aesthetic: "Warm ivory, soft cream surfaces, airy sunlit gold.",
    defaultVolume: 0.4,
    swatch: ["#fdf8ee", "#b98a2f", "#e8dcc2"],
  },
  {
    id: "lightfantasy-celestial",
    name: "Light Fantasy — Variant 2 · Celestial Dew",
    section: "light-fantasy",
    defaultTheme: "lightfantasy-celestial",
    defaultTrack: SHIPPED_TRACK_LABEL,
    defaultTrackUrl: SHIPPED_TRACK_URL,
    aesthetic: "Soft mint, pale pearl, luminous dew-light borders.",
    defaultVolume: 0.4,
    swatch: ["#f2fbf7", "#3fa88b", "#cfe8de"],
  },
];

export const DEFAULT_UI: UiId = "right-side-up";

const BY_ID = new Map<string, UiDefinition>(UIS.map((ui) => [ui.id, ui]));

export function isUiId(value: string | null | undefined): value is UiId {
  return !!value && BY_ID.has(value);
}

export function uiById(id: string | null | undefined): UiDefinition {
  return BY_ID.get(id ?? "") ?? UIS[0];
}

export function uiSection(id: UiSectionId): UiSection {
  return UI_SECTIONS.find((s) => s.id === id) ?? UI_SECTIONS[0];
}
