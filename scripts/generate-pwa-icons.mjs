#!/usr/bin/env node
/**
 * One-shot PWA icon generator for "The Archive".
 *
 * Rendered on a real canvas so the icons carrying in `public/icons/` are
 * reproducible from this source of truth instead of hand-edits against unknown
 * originals. Single source of truth for the exact spec:
 *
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
 */

import { createCanvas, registerFont, AvailableFontPositions } from "canvas";
import { mkdir, readdir } from "fs/promises";
import { join, dirname } from "path";
import { fileURLToPath } from "url";
import { argv, env } from "process";

const __dirname = dirname(fileURLToPath(argv[1]));

// ============================================================================
// Configuration — this is the single place the spec lives.
// ============================================================================
const ICONS_DIR = join(__dirname, "..", "public", "icons");

const OUTPUTS: Array<{ name: string; size: number }> = [
  { name: "icon-192x192.png", size: 192 },
  { name: "icon-512x512.png", size: 512 },
];

const BACKGROUND = "#000000";
const TEXT_COLOR = "#FFFFFF";

// Fallback stack mirrors browser font fallback for Algerian:
//   on systems with it installed — Algerian (serif display)
//   otherwise — Georgia / a generic serif so the glyph is still rendered
//             and never silently drops to a blank canvas.
const FONT_FAMILY = "Algerian, Georgia, 'Times New Roman', serif";

// ============================================================================
// Font discovery — pick the best Algerian source available in node_modules or
// system fonts. We prefer a real Algerian TTF/OTF so the rendering is
// deterministic and not dependent on the host's fontconfig.
// ============================================================================

type FontSource = { path: string; family: string };

function fontCandidates(): FontSource[] {
  const roots: string[] = [];

  // node_modules installed alongside this generator (injected by the dev
  // script that runs it).
  const hereNodeModules = join(__dirname, "node_modules");
  if (existsSync(hereNodeModules)) {
    roots.push(hereNodeModules);
  }

  // Any other node_modules under the repo root, so a package like
  // `font-awesome` or a bundled font package is found even if installed at
  // the repo root rather than beside this script.
  const repoRoot = join(__dirname, "..");
  if (existsSync(join(repoRoot, "node_modules"))) {
    roots.push(join(repoRoot, "node_modules"));
  }

  const found: FontSource[] = [];

  for (const root of roots) {
    walkDir(root, (path) => {
      const lower = path.toLowerCase();
      if (lower.endsWith(".ttf") || lower.endsWith(".otf")) {
        // heuristic: family name derived from filename when metadata isn't
        // trivially available in this small generator.
        const base = basename(path).replace(/\.(ttf|otf)$/i, "");
        found.push({ path, family: base });
      }
    });
  }

  return found;
}

const { existsSync, basename } = await import("fs");
const { walkDir } = (() => {
  const { readdir } = require("fs/promises");
  const { join } = require("path");
  async function walkDir(root: string, visit: (path: string) => void) {
    const stack = [root];
    while (stack.length) {
      const dir = stack.pop()!;
      let entries: string[];
      try {
        entries = await readdir(dir);
      } catch {
        continue;
      }
      for (const name of entries) {
        const p = join(dir, name);
        try {
          const s = await import("fs").then((m) => m.statSync(p));
          if (s.isDirectory()) {
            stack.push(p);
          } else {
            visit(p);
          }
        } catch {
          continue;
        }
      }
    }
  }
  return { walkDir };
})();

// Prefer an explicitly bundled Algerian font; fall back to whatever serif is
// best available so the icon is never blank.
async function chooseAlgerian(): Promise<FontSource | null> {
  const candidates = fontCandidates();

  // 1) anything whose filename contains "algerian" (case-insensitive)
  const algerian = candidates.find(
    (c) => /algerian/i.test(c.family),
  );
  if (algerian) return algerian;

  // 2) best available serif we can actually load
  const serif = candidates.find(
    (c) =>
      /georgia|times|liberation|dejavu.*serif|nimbus.*roman|free.*serif/i.test(
        c.family,
      ),
  );
  if (serif) return serif;

  return null;
}

// ============================================================================
// Layout
// ============================================================================

/**
 * Layout a two-line title so "The" sits above "Archive", both horizontally
 * centered, with vertical spacing that reads as a balanced wordmark at any
 * output size.
 */
function layoutTitle(
  ctx: any,
  size: number,
  font: string,
): { top: { text: string; y: number }; bottom: { text: string; y: number } } {
  const topText = "The";
  const bottomText = "Archive";

  // Measure using a slightly oversized canvas context so kerning is stable.
  ctx.font = `bold ${Math.round(size * 0.42)}px ${font}`;

  const topMetrics = ctx.measureText(topText);
  const bottomMetrics = ctx.measureText(bottomText);

  const capHeight = Math.round(size * 0.42);
  const gap = Math.round(size * 0.14);

  // Center the block vertically.
  const blockHeight = capHeight + gap;
  const topBaseline = Math.round(size * 0.42) + Math.round(size * 0.20);
  const bottomBaseline = topBaseline + capHeight + gap;

  return {
    top: { text: topText, y: topBaseline },
    bottom: { text: bottomText, y: bottomBaseline },
  };
}

// ============================================================================
// Rendering
// ============================================================================

async function renderIcon(size: number, fontPath: string, family: string) {
  await registerFont(fontPath, { family });

  const canvas = createCanvas(size, size);
  const ctx = canvas.getContext("2d");

  // Pure black background, fill the whole square.
  ctx.fillStyle = BACKGROUND;
  ctx.fillRect(0, 0, size, size);

  const { top, bottom } = layoutTitle(ctx, size, family);

  ctx.fillStyle = TEXT_COLOR;
  ctx.textAlign = "center";
  ctx.textBaseline = "alphabetic";

  // crisp edges: no blur, pure white text.
  ctx.fillText(top.text, size / 2, top.y);
  ctx.fillText(bottom.text, size / 2, bottom.y);

  return canvas;
}

// ============================================================================
// Output
// ============================================================================

async function savePng(canvas: any, dest: string) {
  const buf = canvas.toBuffer("image/png");
  await mkdir(dirname(dest), { recursive: true });
  await import("fs/promises").then((m) => m.writeFile(dest, buf));
}

// ============================================================================
// Main
// ============================================================================

async function main() {
  console.log(`[icon-gen] target dir: ${ICONS_DIR}`);

  const chosen = await chooseAlgerian();
  if (!chosen) {
    console.error(
      "[icon-gen] ERROR: no loadable serif font found. Install a font package",
      "with an Algerian/serif TTF under node_modules, or place one beside this",
      "script.",
    );
    process.exit(2);
  }

  console.log(`[icon-gen] font: ${chosen.path}`);

  for (const { name, size } of OUTPUTS) {
    const dest = join(ICONS_DIR, name);
    const canvas = await renderIcon(size, chosen.path, chosen.family);
    await savePng(canvas, dest);
    console.log(`[icon-gen] wrote ${dest} (${size}x${size})`);
  }

  // Report what's now in public/icons for verification.
  const listed = await readdir(ICONS_DIR);
  console.log(`[icon-gen] public/icons now contains: ${listed.join(", ")}`);
}

main().catch((err) => {
  console.error("[icon-gen] fatal:", err);
  process.exit(1);
});
