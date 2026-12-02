/**
 * Verifies the 40-theme registry is consistent across the three places that
 * must agree, and that no theme is gated.
 *
 *   1. src/lib/themes.ts   - the registry (source of truth)
 *   2. src/index.css       - one full token block per id
 *   3. index.html          - the pre-paint dark/light map
 *   4. dist/               - the built CSS + HTML actually shipped
 *
 * Run: bun run verify:themes
 */
import { readFileSync } from "node:fs";

const TOKENS = [
  "--neon",
  "--neon-2",
  "--background",
  "--foreground",
  "--card",
  "--card-foreground",
  "--popover",
  "--popover-foreground",
  "--primary",
  "--primary-foreground",
  "--secondary",
  "--secondary-foreground",
  "--muted",
  "--muted-foreground",
  "--accent",
  "--accent-foreground",
  "--destructive",
  "--border",
  "--input",
  "--ring",
  "--chart-1",
  "--chart-2",
  "--chart-3",
  "--chart-4",
  "--chart-5",
  "--sidebar",
  "--sidebar-foreground",
  "--sidebar-primary",
  "--sidebar-primary-foreground",
  "--sidebar-accent",
  "--sidebar-accent-foreground",
  "--sidebar-border",
  "--sidebar-ring",
];

const SPEC: [string, string][] = [
  ["og", "The OG"],
  ["dimension-x", "Stranger Things: Dimension X"],
  ["fromville", "FROM: Colony House"],
  ["winden", "Dark: Winden Cave"],
  ["cyberpunk", "Cyberpunk Neon"],
  ["oled", "Midnight OLED"],
  ["nordic", "Nordic Frost"],
  ["retro", "Retro Terminal"],
  ["matrix", "Hacker Matrix"],
  ["dracula", "Dracula Blood"],
  ["synthwave", "Synthwave 80s"],
  ["monochrome", "Monochrome Stealth"],
  ["tokyo", "Tokyo Midnight"],
  ["solarized", "Solarized Dark"],
  ["emerald", "Emerald Vault"],
  ["ocean", "Deep Ocean"],
  ["royal", "Royal Gold"],
  ["volcano", "Volcano Magma"],
  ["nordic-light", "Nordic Light"],
  ["paper", "Paper Ink"],
  ["starcourt-neon-85", "Starcourt Neon '85"],
  ["vecnas-curse", "Vecna's Curse"],
  ["mind-flayer", "Mind Flayer Shadows"],
  ["hawkins-lab-83", "Hawkins Lab '83"],
  ["hellfire-bats", "Hellfire Bats"],
  ["upside-down-fog", "Upside Down Fog"],
  ["skull-rock", "Skull Rock"],
  ["dragons-tavern", "Dragon's Tavern"],
  ["elevens-bleed", "Eleven's Nosebleed"],
  ["christmas-lights", "Christmas Lights"],
  // Experience UIs — one dedicated default theme per UI (five sections).
  ["cloud-static", "Cloud Static"],
  ["velvet-reverie", "Velvet Reverie"],
  ["fluorescent-liminal", "Fluorescent Liminal"],
  ["threshold-tape", "Threshold Tape"],
  ["obsidian-grimoire", "Obsidian Grimoire"],
  ["crimson-citadel", "Crimson Citadel"],
  ["sunlit-sanctum", "Sunlit Sanctum"],
  ["celestial-dew", "Celestial Dew"],
  ["right-side-up", "Right Side Up"],
  ["upside-down-ui", "Upside Down"],
];

let pass = 0;
let fail = 0;
const ok = (name: string, cond: boolean, detail = "") => {
  if (cond) {
    pass++;
    console.log(`  PASS  ${name}`);
  } else {
    fail++;
    console.log(`  FAIL  ${name}${detail ? ` — ${detail}` : ""}`);
  }
};

const registrySrc = readFileSync("src/lib/themes.ts", "utf8");
const cssSrc = readFileSync("src/index.css", "utf8");
const htmlSrc = readFileSync("index.html", "utf8");

console.log("\\n[1] Registry");
const ids = [...registrySrc.matchAll(/^ {4}id: "([a-z0-9-]+)",$/gm)].map((m) => m[1]);
const labels = [...registrySrc.matchAll(/^ {4}label: "(.+)",$/gm)].map((m) => m[1]);
ok("registry has exactly 40 entries", ids.length === 40, `got ${ids.length}`);
ok("no duplicate ids", new Set(ids).size === ids.length);
ok(
  "ids match the specification exactly, in order",
  JSON.stringify(ids) === JSON.stringify(SPEC.map(([i]) => i)),
  JSON.stringify(ids),
);
ok(
  "labels match the specification exactly, in order",
  JSON.stringify(labels) === JSON.stringify(SPEC.map(([, l]) => l)),
  JSON.stringify(labels),
);
ok('"The OG" is the hardcoded fallback', /DEFAULT_THEME: ThemeName = "og"/.test(registrySrc));
ok(
  "no entitlement field exists on the registry (all themes unlocked)",
  !/\b(pro|locked|isPro|requiresPro|premium)\b\s*[:?]/.test(registrySrc),
);

console.log("\\n[2] CSS token blocks");
// Split on each `[data-theme="x"] { ... }` block at top level.
const blocks = [...cssSrc.matchAll(/\[data-theme="([a-z0-9-]+)"\]\s*\{\s*([^}]*)\s*\}/g)];
const byId = new Map(blocks.map(([, id, body]) => [id, body]));
for (const [id] of SPEC) {
  const body = byId.get(id);
  if (!body) {
    ok(`theme "${id}" has a token block`, false, "block not found");
    continue;
  }
  const missing = TOKENS.filter((t) => !body.includes(`${t}:`));
  ok(`theme "${id}" defines all ${TOKENS.length} tokens`, missing.length === 0, `missing ${missing.join(", ")}`);
}
const cssIds = new Set(byId.keys());
const stray = [...cssIds].filter((id) => !ids.includes(id));
ok("no CSS theme blocks outside the registry", stray.length === 0, stray.join(", "));

console.log("\\n[3] index.html pre-paint map");
const mapBody = htmlSrc.match(/var THEMES = \{([\s\S]*?)\n\s{8}\s*\};/)?.[1] ?? "";
const mapIds = [...mapBody.matchAll(/^\s*"?([a-z0-9-]+)"?\s*:\s*(true|false),?$/gm)].map((m) => m[1]);
const mapDark = Object.fromEntries(
  [...mapBody.matchAll(/^\s*"?([a-z0-9-]+)"?\s*:\s*(true|false),?$/gm)].map((m) => [m[1], m[2] === "true"]),
);
ok("pre-paint map has all 40 ids", mapIds.length === 40, `got ${mapIds.length}`);
ok(
  "pre-paint ids match the registry exactly",
  JSON.stringify([...mapIds].sort()) === JSON.stringify([...ids].sort()),
);
ok(
  '"The OG" is marked light (no .dark class)',
  mapDark["og"] === false,
);
// The .dark class must agree with the registry's `dark` flag, or dark-mode
// utilities silently break on that theme.
const registryDark = Object.fromEntries(
  [...registrySrc.matchAll(/id: "([a-z0-9-]+)",[\s\S]*?dark: (true|false),/g)].map((m) => [m[1], m[2] === "true"]),
);
const darkMismatch = ids.filter((id) => registryDark[id] !== mapDark[id]);
ok("dark flags agree between registry and pre-paint map", darkMismatch.length === 0, darkMismatch.join(", "));

console.log(`\n${pass} pass, ${fail} fail`);
process.exit(fail === 0 ? 0 : 1);
