/**
 * Typography Scaling System (Specification Section 2).
 *
 * The app's whole UI is sized in `rem`, so scaling one custom property on
 * `<html>` rescales headers, badges, buttons, inputs, cards and subtext in one
 * step — no per-component edits, and no chance of one card being missed.
 *
 * Four presets are offered. `medium` is the *default boosted size* (the base
 * scale was already raised from the stock Tailwind defaults); the larger
 * presets add line-height and let flex children grow so nothing truncates.
 */

export type TypePreset = "medium" | "large" | "xlarge" | "ultra";

export interface TypeMeta {
  id: TypePreset;
  label: string;
  /** Shown under the label so the size is legible before switching. */
  hint: string;
  /** `px` value written to the `--app-font-size` custom property. */
  rootPx: number;
  /** `px` for the root line-height — looser as text gets bigger. */
  lineHeight: number;
  /** Base weight, bumped for the Ultra accessible preset. */
  weight: number;
}

export const DEFAULT_TYPE: TypePreset = "medium";

export const TYPE_PRESETS: TypeMeta[] = [
  {
    id: "medium",
    label: "Medium",
    hint: "Default boosted size",
    rootPx: 17,
    lineHeight: 1.55,
    weight: 400,
  },
  {
    id: "large",
    label: "Large",
    hint: "Comfortable reading",
    rootPx: 19,
    lineHeight: 1.6,
    weight: 400,
  },
  {
    id: "xlarge",
    label: "Extra Large",
    hint: "High visibility",
    rootPx: 21,
    lineHeight: 1.65,
    weight: 450,
  },
  {
    id: "ultra",
    label: "Ultra Bold",
    hint: "Accessible",
    rootPx: 23,
    lineHeight: 1.7,
    weight: 600,
  },
];

export function isValidTypePreset(v: string): v is TypePreset {
  return TYPE_PRESETS.some((t) => t.id === v);
}

export function readStoredType(): TypePreset {
  try {
    const v = localStorage.getItem(STORAGE_KEY);
    if (v && isValidTypePreset(v)) return v;
  } catch {
    /* private mode */
  }
  return DEFAULT_TYPE;
}

/**
 * Writes the preset to `<html data-type="…">`. Every size rule in index.css is
 * keyed off that attribute or the `--app-font-size` / `--app-line-height` /
 * `--app-font-weight` variables it sets.
 */
export function applyTypePreset(preset: TypePreset) {
  const meta = TYPE_PRESETS.find((t) => t.id === preset) ?? TYPE_PRESETS[0];
  const root = document.documentElement;
  root.dataset.type = meta.id;
  root.style.setProperty("--app-font-size", `${meta.rootPx}px`);
  root.style.setProperty("--app-line-height", String(meta.lineHeight));
  root.style.setProperty("--app-font-weight", String(meta.weight));
  try {
    localStorage.setItem(STORAGE_KEY, preset);
  } catch {
    /* private mode */
  }
}

export const STORAGE_KEY = "archive.type";