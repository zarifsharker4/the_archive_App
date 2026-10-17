/**
 * Verifies the PWA is packageable by PWABuilder / the Microsoft Store.
 *
 * PWABuilder does not just read the manifest — it audits the *running* app:
 * it needs a linked manifest with 192x192 and 512x512 PNG icons (a maskable
 * entry), at least one store screenshot, a registered service worker that has
 * a fetch handler, and every referenced URL actually resolving. A manifest that
 * points at a missing file fails the package with a generic error, so each
 * reference is checked against the files on disk here.
 *
 * Run: bun run verify:pwa
 */
import { existsSync, readFileSync } from "node:fs";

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

const read = (p: string) => {
  try {
    return readFileSync(p, "utf8");
  } catch {
    return "";
  }
};

/** PNG dimensions straight from the IHDR chunk — no image library needed. */
const pngSize = (path: string): { w: number; h: number } | null => {
  try {
    const buf = readFileSync(path);
    const signature = "89504e470d0a1a0a";
    if (buf.subarray(0, 8).toString("hex") !== signature) return null;
    if (buf.subarray(12, 16).toString("ascii") !== "IHDR") return null;
    return { w: buf.readUInt32BE(16), h: buf.readUInt32BE(20) };
  } catch {
    return null;
  }
};

console.log("\n[1] Manifest is linked, valid, and complete");

const html = read("index.html");
ok("index.html links the manifest", /rel="manifest"\s+href="\/manifest\.webmanifest"/.test(html));

type Icon = { src: string; sizes: string; type: string; purpose?: string };
type Shot = { src: string; sizes: string; type: string; form_factor?: string; label?: string };
let manifest: { icons?: Icon[]; screenshots?: Shot[]; start_url?: string; display?: string; name?: string; theme_color?: string; background_color?: string } = {};
let parsed = false;
try {
  manifest = JSON.parse(read("public/manifest.webmanifest"));
  parsed = true;
} catch {
  parsed = false;
}
ok("public/manifest.webmanifest parses as JSON", parsed);
ok("manifest has a name and start_url", !!manifest.name && !!manifest.start_url);
ok(
  "manifest declares an installable display mode",
  manifest.display === "standalone" || manifest.display === "fullscreen",
  String(manifest.display),
);

console.log("\n[2] Icons meet the store size requirements");

const icons = manifest.icons ?? [];
const pngIcon = (size: string) =>
  icons.find((i) => i.sizes === size && i.type === "image/png");
for (const size of ["192x192", "512x512"]) {
  const icon = pngIcon(size);
  ok(`manifest lists a ${size} PNG icon`, !!icon, icon ? "" : "missing entry");
  if (icon) {
    const path = `public${icon.src}`;
    ok(`${size} icon file exists at ${icon.src}`, existsSync(path));
    const dims = pngSize(path);
    const [w, h] = size.split("x").map(Number);
    ok(
      `${size} icon is a real PNG of exactly ${size}`,
      !!dims && dims.w === w && dims.h === h,
      dims ? `${dims.w}x${dims.h}` : "not a PNG",
    );
    ok(
      `${size} icon declares a maskable purpose`,
      (icon.purpose ?? "").split(/\s+/).includes("maskable"),
      icon.purpose,
    );
  }
}

console.log("\n[3] Screenshots are declared and present");

const shots = manifest.screenshots ?? [];
ok("manifest declares at least one screenshot", shots.length > 0);
ok(
  "manifest declares mobile (narrow) and desktop (wide) screenshots",
  shots.some((s) => s.form_factor === "narrow") && shots.some((s) => s.form_factor === "wide"),
  shots.map((s) => s.form_factor ?? "unset").join(","),
);
for (const shot of shots) {
  const path = `public${shot.src}`;
  const dims = pngSize(path);
  const [w, h] = shot.sizes.split("x").map(Number);
  ok(
    `screenshot ${shot.src} is a ${shot.sizes} PNG`,
    !!dims && dims.w === w && dims.h === h,
    dims ? `${dims.w}x${dims.h}` : "missing/not a PNG",
  );
}

console.log("\n[4] Service worker is registered and installable");

const sw = read("public/sw.js");
ok("public/sw.js exists and is non-trivial", sw.length > 500, `${sw.length} bytes`);
ok("service worker has an install handler", /addEventListener\(\s*["']install["']/.test(sw));
ok("service worker has a fetch handler", /addEventListener\(\s*["']fetch["']/.test(sw));
ok("service worker calls skipWaiting", /skipWaiting\(\)/.test(sw));
ok(
  "src/main.tsx registers /sw.js",
  /navigator\.serviceWorker\.register\(\s*["']\/sw\.js["']/.test(read("src/main.tsx")),
);
ok(
  "service worker precache list includes the app shell and manifest",
  /cache\.addAll\(\[[\s\S]*?["']\/["'][\s\S]*?manifest\.webmanifest/.test(sw),
);
const precached = [...sw.matchAll(/"(\/[^"]+\.(?:png|svg|webmanifest))"/g)].map((m) => m[1]);
ok(
  "every precached asset exists in public/",
  precached.length > 0 && precached.every((src) => existsSync(`public${src}`)),
  precached.filter((src) => !existsSync(`public${src}`)).join(", "),
);

console.log(`\n${pass} pass, ${fail} fail`);
process.exit(fail === 0 ? 0 : 1);
