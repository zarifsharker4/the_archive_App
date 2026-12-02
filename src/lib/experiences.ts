/**
 * The Archive — Experience registry.
 *
 * Ten distinct UIs, organised into five sections (two per section). Each entry
 * owns a dedicated default theme (`ExperienceDef.theme`, declared in
 * `src/lib/themes.ts` and painted by `src/index.css`) plus a default background
 * music assignment for Master Controls.
 *
 * The registry is the single source of truth for:
 *   - the section/UI gallery rendered in Settings → UI,
 *   - which theme "Reset to Default" restores,
 *   - the default track label used by the per-UI audio player.
 *
 * Selecting an experience applies its dedicated theme and persists the pick to
 * `localStorage["archive.experience"]`. Selecting a normal Settings theme does
 * NOT clear the active experience: the UI keeps its identity, only the palette
 * changes — which is exactly why Settings offers "Reset to Default" while a
 * specialised UI is active.
 */

import { applyTheme, isValidTheme, type ThemeName } from "@/lib/themes";

export type ExperienceSectionId =
  | "dreamcore"
  | "backrooms"
  | "dark-fantasy"
  | "light-fantasy"
  | "upside";

export interface ExperienceSection {
  id: ExperienceSectionId;
  label: string;
  blurb: string;
}

export interface ExperienceDef {
  id: string;
  /** Display name of the UI. */
  name: string;
  section: ExperienceSectionId;
  /** The aesthetic and mindset this UI is built around. */
  mindset: string;
  /** The concrete visual direction (palette, surfaces, mood). */
  visual: string;
  /** Dedicated default theme — restored by "Reset to Default". */
  theme: ThemeName;
  /** Default background music assignment, shown in Master Controls. */
  defaultTrack: string;
  /** Two-stop swatch used by the gallery card. */
  swatch: [string, string, string];
}

export const EXPERIENCE_SECTIONS: ExperienceSection[] = [
  {
    id: "dreamcore",
    label: "Dreamcore",
    blurb: "Nostalgic, hazy surrealism — drifting through soft clouds and old static.",
  },
  {
    id: "backrooms",
    label: "Backrooms",
    blurb: "Liminal stillness — empty corridors, restricted thresholds, suspended time.",
  },
  {
    id: "dark-fantasy",
    label: "Dark Fantasy",
    blurb: "Arcane scholarship and shadowed fortresses, lit by gold and crimson.",
  },
  {
    id: "light-fantasy",
    label: "Light Fantasy",
    blurb: "Sunlit sanctuaries and dewy dawn light — calm, airy, weightless.",
  },
  {
    id: "upside",
    label: "Upside / Parallel",
    blurb: "Grounded everyday reality, and its inverted, atmospheric counterpart.",
  },
];

export const EXPERIENCES: ExperienceDef[] = [
  // ── Section 1: Dreamcore ────────────────────────────────────────────────
  {
    id: "cloud-static",
    name: "Cloud Static",
    section: "dreamcore",
    mindset:
      "Nostalgic, dreamy, slightly hazy surrealism — like drifting through soft clouds and old television static.",
    visual:
      "Pastel lavender and soft sky blue over cloud-white gradients, gentle glass blur, soft rounded corners and calm ethereal highlights.",
    theme: "cloud-static",
    defaultTrack: "Cloud Static — soft hiss and slow lavender pads",
    swatch: ["#eef1ff", "#8f8bd6", "#bcd9f7"],
  },
  {
    id: "velvet-reverie",
    name: "Velvet Reverie",
    section: "dreamcore",
    mindset:
      "Deep, comforting daydreaming — warm, romanticised surrealism with a velvety twilight calm.",
    visual:
      "Muted rose, periwinkle and dusky violet, velvet-soft shading and slow transitions that feel like a quiet evening daydream.",
    theme: "velvet-reverie",
    defaultTrack: "Velvet Reverie — dusk strings in slow motion",
    swatch: ["#1d1526", "#d79bb4", "#8f9ede"],
  },

  // ── Section 2: Backrooms ────────────────────────────────────────────────
  {
    id: "fluorescent-liminal",
    name: "Fluorescent Liminal",
    section: "backrooms",
    mindset:
      "Liminal space isolation — empty, timeless interior corridors with the subtle hum of fluorescent lights.",
    visual:
      "Faded retro yellow and muted fluorescent cream, delicate grid and panel lines, crisp utilitarian borders, quiet uncanny minimalism.",
    theme: "fluorescent-liminal",
    defaultTrack: "Fluorescent Liminal — 60 Hz hum and distant air handling",
    swatch: ["#f4efd6", "#8a7c3f", "#d9cf9c"],
  },
  {
    id: "threshold-tape",
    name: "Threshold Tape",
    section: "backrooms",
    mindset:
      "Borderline, restricted-zone stillness — unmarked thresholds, abandoned hallways and suspended time.",
    visual:
      "Weathered beige and off-white plaster, restrained hazard and marker accents, structured archive panels with a lone-explorer mood.",
    theme: "threshold-tape",
    defaultTrack: "Threshold Tape — tape flutter in an empty stairwell",
    swatch: ["#efe9dd", "#8a7355", "#c9b79a"],
  },

  // ── Section 3: Dark Fantasy ─────────────────────────────────────────────
  {
    id: "obsidian-grimoire",
    name: "Obsidian Grimoire",
    section: "dark-fantasy",
    mindset:
      "Arcane scholarship — ancient forbidden tomes and dark medieval mystery.",
    visual:
      "Deep obsidian and charcoal surfaces, antique gold accents, refined dark borders and high-contrast readable cards built for deep focus.",
    theme: "obsidian-grimoire",
    defaultTrack: "Obsidian Grimoire — candlelit chant and low drone",
    swatch: ["#0c0b10", "#c8a86a", "#211d27"],
  },
  {
    id: "crimson-citadel",
    name: "Crimson Citadel",
    section: "dark-fantasy",
    mindset:
      "A dramatic dark fortress — gothic grandeur and an intense, shadowed atmosphere.",
    visual:
      "Pitch and iron dark bases, controlled crimson and burgundy highlights, sharp dramatic contrast and bold dark-fantasy card framing.",
    theme: "crimson-citadel",
    defaultTrack: "Crimson Citadel — war drums beyond the walls",
    swatch: ["#0a0608", "#c8323f", "#2b0f14"],
  },

  // ── Section 4: Light Fantasy ────────────────────────────────────────────
  {
    id: "sunlit-sanctum",
    name: "Sunlit Sanctum",
    section: "light-fantasy",
    mindset:
      "A peaceful sunlit sanctuary — warm morning rays and a serene enchanted refuge.",
    visual:
      "Warm ivory and soft cream surfaces, gentle sunlit gold accents, airy spacing and calm daytime readability.",
    theme: "sunlit-sanctum",
    defaultTrack: "Sunlit Sanctum — harp over a morning breeze",
    swatch: ["#fbf6ea", "#a97b32", "#e8d9ba"],
  },
  {
    id: "celestial-dew",
    name: "Celestial Dew",
    section: "light-fantasy",
    mindset:
      "Ethereal dawn — dewy botanical light and a weightless fantasy clarity.",
    visual:
      "Soft mint and pale pearl, delicate sky and dew highlights, light luminous borders and refreshing visual balance.",
    theme: "celestial-dew",
    defaultTrack: "Celestial Dew — dripping water and bright chimes",
    swatch: ["#f2fbf7", "#3f9b82", "#cfece0"],
  },

  // ── Section 5: Upside / Parallel ────────────────────────────────────────
  {
    id: "right-side-up",
    name: "Right Side Up",
    section: "upside",
    mindset:
      "Normal, grounded, upright everyday reality — clean, familiar, dependable.",
    visual:
      "A balanced light/neutral structural UI with clear hierarchy and everyday controls you never have to think about.",
    theme: "right-side-up",
    defaultTrack: "Right Side Up — quiet room tone",
    swatch: ["#ffffff", "#2f3440", "#e6e8ec"],
  },
  {
    id: "upside-down-ui",
    name: "Upside Down",
    section: "upside",
    mindset:
      "An inverted, eerie parallel dimension — dark, atmospheric and suspenseful.",
    visual:
      "An inverted, darkened structure with shadowy deep-crimson and ash undertones, atmospheric glow and distinct parallel-world styling.",
    theme: "upside-down-ui",
    defaultTrack: "Upside Down — cold wind and reversed swells",
    swatch: ["#07090c", "#c2182c", "#7f9bb0"],
  },
];

const STORAGE_KEY = "archive.experience";
const THEME_OVERRIDE_KEY = "archive.experience.themes";

const VALID_IDS = new Set(EXPERIENCES.map((e) => e.id));
const listeners = new Set<() => void>();

export function isExperienceId(v: string | null | undefined): boolean {
  return !!v && VALID_IDS.has(v);
}

export function experienceById(id: string | null | undefined): ExperienceDef | null {
  if (!id) return null;
  return EXPERIENCES.find((e) => e.id === id) ?? null;
}

export function experiencesInSection(section: ExperienceSectionId): ExperienceDef[] {
  return EXPERIENCES.filter((e) => e.section === section);
}

/** The active specialised UI, or null when the app is on a normal theme. */
export function readActiveExperience(): string | null {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    return isExperienceId(raw) ? raw : null;
  } catch {
    return null;
  }
}

export function getActiveExperience(): string | null {
  return readActiveExperience();
}

export function subscribeExperience(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

function emit() {
  for (const fn of listeners) {
    try {
      fn();
    } catch {
      /* a broken listener must never break the rest */
    }
  }
}

/**
 * Per-UI theme overrides. Selecting a normal Settings theme while an experience
 * is active stores the pick here instead of clearing the experience, so
 * "Reset to Default" has something to undo.
 */
export function readThemeOverrides(): Record<string, ThemeName> {
  try {
    const raw = localStorage.getItem(THEME_OVERRIDE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    const out: Record<string, ThemeName> = {};
    for (const [key, value] of Object.entries(parsed ?? {})) {
      if (typeof value === "string" && isValidTheme(value)) out[key] = value;
    }
    return out;
  } catch {
    return {};
  }
}

export function writeThemeOverride(experienceId: string, theme: ThemeName): void {
  const all = readThemeOverrides();
  all[experienceId] = theme;
  try {
    localStorage.setItem(THEME_OVERRIDE_KEY, JSON.stringify(all));
  } catch {
    /* private mode */
  }
}

export function clearThemeOverride(experienceId: string): void {
  const all = readThemeOverrides();
  delete all[experienceId];
  try {
    localStorage.setItem(THEME_OVERRIDE_KEY, JSON.stringify(all));
  } catch {
    /* private mode */
  }
}

/** Switch to a specialised UI: applies its dedicated theme and persists it. */
export function setActiveExperience(id: string | null): boolean {
  const def = experienceById(id);
  if (!def) return false;
  try {
    localStorage.setItem(STORAGE_KEY, def.id);
  } catch {
    /* private mode */
  }
  const override = readThemeOverrides()[def.id];
  applyTheme(override ?? def.theme);
  emit();
  return true;
}

export function clearActiveExperience(): void {
  try {
    localStorage.removeItem(STORAGE_KEY);
  } catch {
    /* private mode */
  }
  emit();
}

/**
 * "Reset to Default": restore the active UI's dedicated default theme and drop
 * any palette override recorded for it. Audio customisation is cleared by the
 * player module (`revertExperienceTrack`) so this module stays storage-only.
 */
export function resetExperienceToDefault(id: string | null): ExperienceDef | null {
  const def = experienceById(id);
  if (!def) return null;
  clearThemeOverride(def.id);
  applyTheme(def.theme);
  emit();
  return def;
}
