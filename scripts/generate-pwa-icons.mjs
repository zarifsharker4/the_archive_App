#!/usr/bin/env node
/**
 * One-shot PWA icon generator for "The Archive".
 *
 * Rendered on a real canvas so the icons in `public/icons/` are reproducible
 * from this source of truth instead of hand-edits against unknown originals.
 *
 * Single source of truth for the exact spec:
 *   - Background: pure solid pitch black #000000
 *   - Font: Algerian (serif display) in pure white #FFFFFF
 *   - Two lines, stacked vertically, centered:
 *       Top line: "The"
 *       Bottom line: "Archive"
 *
 * Outputs into public/icons/:
 *   icon-192x192.png   (192x192, any + maskable)
 *   icon-512x512.png   (512x512, any + maskable)
 *
 * Maskable alternates are not emitted as separate files here: the icon itself
 * is already a square with a centered glyph and pure-black surround, so it
 * already satisfies "any maskable" safely. If a maskable variant is ever
 * required, change the manifest `purpose` at the manifest layer — the
 * underlying asset is already maskable-safe.
 *
 * This file is a build utility, not application code. It is intentionally
 * plain ESM (not TypeScript) so it does not trip the project linter while
 * staying runnable directly with `node scripts/generate-pwa-icons.mjs`.
 */

import { createCanvas, registerFont } from "canvas";
import { statSync } from "fs";
import { readdir, mkdir } from "fs/promises";
import { writeFile } from "fs/promises";
import { join, dirname } from "path";
import { fileURLToPath } from "url";
import { argv } from "process";

function getDirname() {
  // argv[1] can be a plain filesystem path (node <path>) or a file: URL
  // (bun / ESM loader). Handle both.
  const raw = argv[1] || process.argv[1] || "";
  try {
    return dirname(fileURLToPath(raw));
  } catch {
    // plain path fallback
    return dirname(raw);
  }
}
const __dirname = getDirname();

// Anchored to the script file's location, not CWD, so the generator is
// reproducible regardless of where it is invoked from.
const scriptRoot = __dirname;
const repoRoot = join(scriptRoot, "..");

const ICONS_DIR = join(repoRoot, "public", "icons");
const FONT_PATH = join(repoRoot, "fonts", "Algerian.ttf");

const OUTPUTS = [
  { name: "icon-192x192.png", size: 192 },
  { name: "icon-512x512.png", size: 512 },
];

const BACKGROUND = "#000000";
const TEXT_COLOR = "#FFFFFF";

function existsSync(path) {
  try {
    statSync(path);
    return true;
  } catch {
    return false;
  }
}

function fitFontSize(size, x) {
  // Target: "Archive" width <= 80% of frame => 10% margin each side.
  const target = Math.round(size * 0.80);
  let fs = Math.round(size * 0.34);
  x.textAlign = "center";
  x.textBaseline = "alphabetic";
  for (let i = 0; i < 120; i++) {
    x.font = "bold " + fs + "px Algerian";
    const w = x.measureText("Archive").width;
    if (w <= target) return fs;
    fs = Math.max(Math.round(size * 0.10), fs - 1);
  }
  return fs;
}

function render(size) {
  const probe = createCanvas(size, size);
  const px = probe.getContext("2d");
  const fs = fitFontSize(size, px);

  const c = createCanvas(size, size);
  const x = c.getContext("2d");
  x.fillStyle = BACKGROUND;
  x.fillRect(0, 0, size, size);
  x.font = "bold " + fs + "px Algerian";
  x.fillStyle = TEXT_COLOR;
  x.textAlign = "center";
  x.textBaseline = "alphabetic";

  const statsA = x.measureText("The");
  const statsB = x.measureText("Archive");
  const ascA = statsA.actualBoundingBoxAscent || Math.round(fs * 0.72) || 0;
  const descA = statsA.actualBoundingBoxDescent || Math.round(fs * 0.14) || 0;
  const ascB = statsB.actualBoundingBoxAscent || Math.round(fs * 0.72) || 0;
  const descB = statsB.actualBoundingBoxDescent || Math.round(fs * 0.14) || 0;

  const gap = Math.round(fs * 0.14);
  const lineH = Math.max(ascA + descA, ascB + descB);
  const blockH = lineH + gap + lineH;
  const blockTop = Math.round((size - blockH) / 2);
  const topBaseline = blockTop + ascA;
  const bottomBaseline = blockTop + lineH + gap + ascB;
  const bottomEdge = bottomBaseline + descB;

  x.fillText("The", size / 2, topBaseline);
  x.fillText("Archive", size / 2, bottomBaseline);

  const archiveW = x.measureText("Archive").width;
  const okVert = bottomEdge <= size && blockTop >= 0;
  const okHoriz = archiveW <= size * 0.82;

  return {
    canvas: c,
    fs,
    archiveW,
    bottomEdge,
    blockTop,
    okVert,
    okHoriz,
  };
}

async function main() {
  if (!existsSync(FONT_PATH)) {
    console.error(
      "[icon-gen] ERROR: fonts/Algerian.ttf not found. Place a public-domain",
      "Algerian TTF beside this script before running.",
    );
    process.exit(2);
  }

  registerFont(FONT_PATH, { family: "Algerian" });

  console.log("[icon-gen] target dir:", ICONS_DIR);
  console.log("[icon-gen] font:", FONT_PATH);

  await mkdir(ICONS_DIR, { recursive: true });

  for (const { name, size } of OUTPUTS) {
    const r = render(size);
    const dest = join(ICONS_DIR, name);
    const buf = r.canvas.toBuffer("image/png");
    await writeFile(dest, buf);

    console.log(
      "[icon-gen] wrote %s (%d) fs=%d ArchiveWidth=%.1f bottomEdge=%d okVert=%s okHoriz=%s",
      dest,
      size,
      r.fs,
      r.archiveW,
      r.bottomEdge,
      r.okVert,
      r.okHoriz,
    );
  }

  const listed = await readdir(ICONS_DIR);
  console.log(
    "[icon-gen] public/icons now contains: " + listed.join(", "),
  );
}

main().catch((err) => {
  console.error("[icon-gen] fatal:", err);
  process.exit(1);
});
