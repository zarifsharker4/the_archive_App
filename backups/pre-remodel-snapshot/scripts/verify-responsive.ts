/**
 * Cross-device layout invariants.
 *
 * There is no browser in CI (or in this workspace), so this cannot measure a
 * real 320px viewport. What it *can* do is enforce the rules whose violation is
 * what actually breaks a layout on a phone, a tablet or an installed desktop
 * window — each check below corresponds to a failure mode that has bitten this
 * app before:
 *
 *   • `100vh` → taller than the visible area while a mobile URL bar is showing,
 *     so the last row of a screen sits under the bar.
 *   • a fixed-position bar without `env(safe-area-inset-bottom)` → hidden behind
 *     the home indicator in an installed app.
 *   • a dialog without a max height → a tall composer is centred off both edges
 *     and cannot be scrolled.
 *   • a fixed pixel width without a `max-w-` guard → horizontal scroll on 320px.
 *   • missing `min-width: 0` on flex/grid children → long labels push the row
 *     wider than the viewport instead of truncating.
 *
 * Run: bun run verify:responsive
 */
import { readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";

let pass = 0;
let fail = 0;

function ok(name: string, condition: boolean, detail = "") {
  if (condition) {
    pass++;
    console.log(`  PASS  ${name}`);
  } else {
    fail++;
    console.log(`  FAIL  ${name}${detail ? ` — ${detail}` : ""}`);
  }
}

const read = (file: string) => {
  try {
    return readFileSync(file, "utf8");
  } catch {
    return "";
  }
};

function walk(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(dir)) {
    const full = path.join(dir, entry);
    if (statSync(full).isDirectory()) walk(full, out);
    else if (/\.(tsx|ts|css)$/.test(entry)) out.push(full);
  }
  return out;
}

const sources = walk("src");

/** Strip block/line comments so documentation prose never trips a rule. */
const stripComments = (text: string) =>
  text.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:])\/\/.*$/gm, "$1");

console.log("\n[1] Viewport and type scaling");

const html = read("index.html");
ok(
  "the viewport meta declares width=device-width",
  /<meta\s+name="viewport"[^>]*width=device-width/.test(html),
);
ok(
  "the viewport meta opts into safe-area insets",
  /<meta\s+name="viewport"[^>]*viewport-fit=cover/.test(html),
  "without it env(safe-area-inset-*) is always 0",
);
ok(
  "pinch zoom is still allowed",
  !/user-scalable\s*=\s*no|maximum-scale\s*=\s*1(?!\d)/.test(html),
  "disabling zoom fails accessibility on every device",
);

const css = read("src/index.css");
ok(
  "the html box sets text-size-adjust",
  /-webkit-text-size-adjust:\s*100%/.test(css) || /text-size-adjust:\s*100%/.test(css),
  "iOS inflates text in landscape and breaks the rhythm without it",
);
ok(
  "the font size is driven by one token",
  /--app-font-size/.test(css) && /font-size:\s*var\(--app-font-size/.test(css),
);

console.log("\n[2] No viewport-unit traps");

const viewportUnit = /\b\d+(?:\.\d+)?vh\b/g;
const viewportHits: string[] = [];
for (const file of sources) {
  const text = stripComments(read(file));
  for (const match of text.match(viewportUnit) ?? []) {
    viewportHits.push(`${file}: ${match}`);
  }
}
ok(
  "no `vh` heights remain anywhere in src",
  viewportHits.length === 0,
  viewportHits.slice(0, 5).join(", "),
);
ok(
  "screen height utilities are replaced by dvh",
  !/\b(?:h|min-h|max-h)-screen\b/.test(stripComments(sources.map(read).join("\n"))),
  "use min-h-dvh / h-dvh so the mobile URL bar cannot clip the page",
);
ok(
  "dialogs are bounded in dvh",
  /max-h-\[calc\(100dvh-2rem\)\]/.test(read("src/components/ui/dialog.tsx")),
);
ok(
  "dialogs scroll their own content",
  /overflow-y-auto/.test(read("src/components/ui/dialog.tsx")),
  "a tall dialog is otherwise unreachable on a phone",
);

console.log("\n[3] Small-screen overflow guards");

ok(
  "html and body clip horizontal overflow",
  /overflow-x:\s*clip/.test(css),
  "the last-resort guard behind the structural fixes",
);
ok(
  "flex and grid children may shrink below their content",
  /@media\s*\(width\s*<\s*64rem\)[\s\S]{0,400}min-width:\s*0/.test(css.replace(/\n/g, "\n")),
);
ok(
  "long button labels wrap below the desktop breakpoint",
  /button,[\s\S]{0,120}white-space:\s*normal/.test(css),
);

const fixedWidths: string[] = [];
for (const file of sources.filter((file) => file.endsWith(".tsx"))) {
  const text = stripComments(read(file));
  for (const match of text.matchAll(/className=(?:"([^"]*)"|\{cn\(([\s\S]*?)\)\})/g)) {
    const classes = match[1] ?? match[2] ?? "";
    for (const width of classes.matchAll(/\bw-\[(\d{3,})px\]/g)) {
      if (Number(width[1]) < 320) continue; // a small handle inside a panel
      if (!/max-w-/.test(classes) && !/\bw-full\b/.test(classes)) {
        fixedWidths.push(`${path.basename(file)}: ${width[0]}`);
      }
    }
  }
}
ok(
  "no fixed width over 320px without a max-width guard",
  fixedWidths.length === 0,
  fixedWidths.slice(0, 5).join(", "),
);

console.log("\n[4] Installed-app chrome (safe areas)");

const shell = read("src/components/archive/AppShell.tsx");
ok(
  "the mobile bottom nav clears the home indicator",
  /fixed inset-x-0 bottom-0[\s\S]{0,200}pb-\[env\(safe-area-inset-bottom\)\]/.test(shell),
);
ok(
  "page content is padded past the fixed nav",
  /pb-\[calc\(5\.5rem\+env\(safe-area-inset-bottom\)\)\]/.test(shell),
);
ok(
  "nav tabs meet the 44px touch-target minimum",
  /min-h-12/.test(shell) && /MOBILE_TAB_CLASS[\s\S]{0,200}min-h-12/.test(shell),
);
ok(
  "the bottom sheet respects the home indicator",
  /side === "bottom"[\s\S]{0,200}env\(safe-area-inset-bottom\)/.test(read("src/components/ui/sheet.tsx")),
);
ok(
  "the desktop shell and the mobile shell are mutually exclusive",
  /lg:hidden/.test(shell) && /max-lg:hidden/.test(shell),
  "both layouts must never paint at the same width",
);

console.log("\n[5] Window Controls Overlay layout");

ok(
  "the title bar strip is reserved only in the overlay display mode",
  /@media\s*\(display-mode:\s*window-controls-overlay\)[\s\S]{0,300}titlebar-area-height/.test(css),
);
ok(
  "full-height shells discount the title bar",
  /--titlebar-height[\s\S]{0,400}calc\(100dvh - var\(--titlebar-height\)\)/.test(css),
);

console.log(`\n${pass} pass, ${fail} fail`);
process.exit(fail === 0 ? 0 : 1);
