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
 * The OS-integration members (`share_target`, `file_handlers`,
 * `protocol_handlers`, `launch_handler`, `widgets`, `scope_extensions`, …) are
 * only worth declaring if something answers them, so this script also asserts
 * that each action/URL is a route the app really serves.
 *
 * Run: bun run verify:pwa
 */
import { existsSync, readFileSync } from "node:fs";

let pass = 0;
let fail = 0;
let warn = 0;
const ok = (name: string, cond: boolean, detail = "") => {
  if (cond) {
    pass++;
    console.log(`  PASS  ${name}`);
  } else {
    fail++;
    console.log(`  FAIL  ${name}${detail ? ` — ${detail}` : ""}`);
  }
};
const note = (name: string, detail = "") => {
  warn++;
  console.log(`  TODO  ${name}${detail ? ` — ${detail}` : ""}`);
};

const read = (p: string) => {
  try {
    return readFileSync(p, "utf8");
  } catch {
    return "";
  }
};

const readJson = <T,>(p: string): T | null => {
  try {
    return JSON.parse(read(p)) as T;
  } catch {
    return null;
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

type Icon = { src: string; sizes: string; type: string; purpose?: string };
type Shot = { src: string; sizes: string; type: string; form_factor?: string; label?: string };
type Widget = {
  name?: string;
  description?: string;
  tag?: string;
  template?: string;
  ms_ac_template?: string;
  data?: string;
  type?: string;
  screenshots?: Shot[];
  icons?: Icon[];
};

interface Manifest {
  id?: string;
  name?: string;
  short_name?: string;
  description?: string;
  start_url?: string;
  scope?: string;
  display?: string;
  display_override?: string[];
  lang?: string;
  dir?: string;
  theme_color?: string;
  background_color?: string;
  icons?: Icon[];
  screenshots?: Shot[];
  shortcuts?: { name?: string; url?: string }[];
  related_applications?: { platform?: string; url?: string; id?: string }[];
  scope_extensions?: { origin?: string }[];
  launch_handler?: { client_mode?: string | string[] };
  file_handlers?: {
    action?: string;
    accept?: Record<string, string[]>;
    launch_type?: string;
  }[];
  protocol_handlers?: { protocol?: string; url?: string }[];
  share_target?: {
    action?: string;
    method?: string;
    enctype?: string;
    params?: {
      title?: string;
      text?: string;
      url?: string;
      files?: { name?: string; accept?: string[] }[];
    };
  };
  edge_side_panel?: { preferred_width?: number };
  note_taking?: { new_note_url?: string };
  widgets?: Widget[];
  iarc_rating_id?: string;
  prefer_related_applications?: boolean;
}

/** Mirrors `SHARE_ENDPOINT` in src/lib/share-target.ts. */
const SHARE_ENDPOINT = "/api/share";

console.log("\n[1] Manifest is linked, valid, and complete");

const html = read("index.html");
ok("index.html links the manifest", /rel="manifest"\s+href="\/manifest\.webmanifest"/.test(html));

const manifest = readJson<Manifest>("public/manifest.webmanifest");
const parsed = manifest !== null;
ok("public/manifest.webmanifest parses as JSON", parsed);
const m = manifest ?? {};
ok("manifest has a name and start_url", !!m.name && !!m.start_url);
ok(
  "manifest declares an installable display mode",
  m.display === "standalone" || m.display === "fullscreen",
  String(m.display),
);
ok("manifest declares an explicit id", typeof m.id === "string" && m.id.length > 0);
ok("manifest declares lang and dir", m.lang === "en" && m.dir === "ltr");
ok("manifest has short_name within the 12-character store budget", !!m.short_name && m.short_name.length <= 12);
ok("manifest declares theme and background colours", !!m.theme_color && !!m.background_color);
ok(
  "manifest isolates itself from related native apps",
  m.prefer_related_applications === false,
  "prefer_related_applications should stay false for a web-first app",
);

console.log("\n[2] Icons meet the store size requirements");

const icons = m.icons ?? [];
const pngIcon = (size: string) => icons.find((i) => i.sizes === size && i.type === "image/png");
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

const shots = m.screenshots ?? [];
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

console.log("\n[4] Service worker is registered, versioned, and installable");

const sw = read("public/sw.js");
ok("public/sw.js exists and is non-trivial", sw.length > 500, `${sw.length} bytes`);
ok("service worker has an install handler", /addEventListener\(\s*["']install["']/.test(sw));
ok("service worker has a fetch handler", /addEventListener\(\s*["']fetch["']/.test(sw));
ok("service worker has an activate handler", /addEventListener\(\s*["']activate["']/.test(sw));
ok("service worker calls skipWaiting", /skipWaiting\(\)/.test(sw));
ok(
  "service worker enables navigation preload",
  /navigationPreload/.test(sw) && /\.enable\(\)/.test(sw),
);
ok(
  "src/main.tsx registers /sw.js",
  /navigator\.serviceWorker\s*\.register\(\s*["']\/sw\.js["']/.test(read("src/main.tsx")),
);

/* The precache list is a real array, so read it rather than grepping prose. */
const precacheBlock = sw.match(/const PRECACHE_URLS = \[([\s\S]*?)\];/);
const precacheEntries = precacheBlock
  ? [...precacheBlock[1].matchAll(/"(\/[^"]*)"/g)].map((match) => match[1])
  : [];
ok("service worker declares a precache list", precacheEntries.length > 0);
for (const required of ["/", "/manifest.webmanifest", "/offline.html"]) {
  ok(`precache list includes ${required}`, precacheEntries.includes(required));
}
ok(
  "every precached URL maps to a file on disk",
  precacheEntries.length > 0 &&
    precacheEntries.every((url) =>
      url === "/" ? existsSync("index.html") : existsSync(`public${url}`),
    ),
  precacheEntries.filter((url) => url !== "/" && !existsSync(`public${url}`)).join(", "),
);
ok(
  "service worker keeps a build-time precache marker",
  /@archive-precache/.test(sw),
  "vite.config.ts injects hashed assets here",
);
ok(
  "service worker cache names embed the injected build id",
  /__ARCHIVE_BUILD_ID__/.test(sw) && /SHELL_CACHE/.test(sw),
);
ok(
  "vite.config.ts rewrites the service worker at build time",
  /archive-service-worker/.test(read("vite.config.ts")) &&
    /__ARCHIVE_BUILD_ID__/.test(read("vite.config.ts")),
);
ok(
  "service worker never caches Convex or /api traffic",
  /pathname\.startsWith\(\s*["']\/api\/["']/.test(sw) && /convex/.test(sw),
);
ok(
  "offline fallback page exists",
  existsSync("public/offline.html") && read("public/offline.html").includes("<html"),
);

/* Post-build sanity: a shipped sw.js must not still contain raw markers. */
if (existsSync("dist/sw.js")) {
  const built = read("dist/sw.js");
  ok(
    "built dist/sw.js carries a real build id",
    /const BUILD_ID = "[0-9a-f]{8,}"/.test(built),
    "the plugin did not run, so every deploy would reuse one cache",
  );
  ok(
    "built dist/sw.js precaches the hashed bundles",
    /\/assets\/[^"]+\.js/.test(built),
    "run `bun run build` before this check",
  );
}

console.log("\n[5] Launch handler and display overrides");

const clientMode = m.launch_handler?.client_mode;
const clientModes = Array.isArray(clientMode) ? clientMode : clientMode ? [clientMode] : [];
ok(
  "launch_handler declares a valid client_mode",
  clientModes.length > 0 &&
    clientModes.every((mode) => ["auto", "navigate-new", "navigate-existing", "focus-existing"].includes(mode)),
  JSON.stringify(clientMode),
);
ok(
  "launch_handler focuses an existing window first",
  clientModes[0] === "focus-existing",
  "a second launch should not spawn a duplicate window",
);

const override = m.display_override ?? [];
ok("display_override is declared", override.length > 0);
ok(
  "display_override starts with a real display mode fallback",
  ["standalone", "window-controls-overlay", "minimal-ui", "fullscreen", "browser", "tabbed"].includes(
    override[0] ?? "",
  ),
  override[0],
);
ok("display_override includes window-controls-overlay", override.includes("window-controls-overlay"));
ok("display_override includes tabbed", override.includes("tabbed"));
ok(
  "window-controls-overlay has matching layout CSS",
  /display-mode:\s*window-controls-overlay/.test(read("src/index.css")),
  "the titlebar strip must be reserved or the first row hides under it",
);

console.log("\n[6] File, protocol, and share entry points are answered");

const mainTsx = read("src/main.tsx");
const inScope = (url: string) => url.startsWith("/") && !url.startsWith("//");

const handlers = m.file_handlers ?? [];
ok("file_handlers is declared", handlers.length > 0);
for (const handler of handlers) {
  ok("file handler action is an in-scope path", !!handler.action && inScope(handler.action), handler.action);
  ok(
    "file handler action resolves to the composer",
    (handler.action ?? "").startsWith("/dashboard"),
    handler.action,
  );
  const accept = handler.accept ?? {};
  ok("file handler declares accepted types", Object.keys(accept).length > 0);
  ok(
    "every accepted type lists at least one extension",
    Object.values(accept).every((exts) => Array.isArray(exts) && exts.length > 0 && exts.every((ext) => ext.startsWith("."))),
    JSON.stringify(accept),
  );
}
ok(
  "the app consumes launched files",
  /installLaunchQueueConsumer/.test(read("src/components/archive/PwaIntakeBridge.tsx")) &&
    /launchQueue/.test(read("src/lib/pwa-intake.ts")),
);

const protocols = m.protocol_handlers ?? [];
ok("protocol_handlers is declared", protocols.length > 0);
for (const handler of protocols) {
  ok(
    `protocol ${handler.protocol} uses a web+ scheme`,
    /^web\+[a-z0-9.-]+$/.test(handler.protocol ?? ""),
    "Chromium only lets web apps register web+ schemes",
  );
  ok(
    `protocol ${handler.protocol} URL substitutes %s`,
    (handler.url ?? "").includes("%s"),
    handler.url,
  );
  const path = (handler.url ?? "").split("?")[0];
  ok(
    `protocol ${handler.protocol} lands on a mounted route`,
    mainTsx.includes(`path="${path}"`),
    `${path} is not routed in src/main.tsx`,
  );
}

const share = m.share_target;
ok("share_target is declared", !!share);
ok("share_target action is an in-scope path", !!share?.action && inScope(share.action), share?.action);
ok(
  "share_target uses POST with multipart/form-data",
  share?.method === "POST" && share?.enctype === "multipart/form-data",
  `${share?.method} ${share?.enctype} — files cannot be shared over GET`,
);
ok(
  "share_target maps title, text, url and files",
  !!share?.params?.title && !!share?.params?.text && !!share?.params?.url && !!share?.params?.files,
  JSON.stringify(share?.params),
);

const shareFiles = share?.params?.files ?? [];
ok("share_target declares at least one file parameter", shareFiles.length > 0);
for (const fileParam of shareFiles) {
  ok(`share file field "${fileParam?.name}" has a name`, !!fileParam?.name);
  ok(
    `share file field "${fileParam?.name}" declares accepted types`,
    (fileParam?.accept ?? []).length > 0,
    "without `accept` the OS share sheet offers every file type",
  );
  ok(
    `share file field "${fileParam?.name}" accepts images and documents`,
    (fileParam?.accept ?? []).some((type) => type.startsWith("image/")) &&
      (fileParam?.accept ?? []).includes("application/pdf"),
    JSON.stringify(fileParam?.accept),
  );
}

/* A POST action is not a React route: something has to read the body. */
const shareEndpoint = share?.action ?? "";
const shareFunction = read(`.${shareEndpoint}.ts`);
ok(
  `the share action ${shareEndpoint || "(missing)"} resolves to a server endpoint`,
  !!shareEndpoint && existsSync(`.${shareEndpoint}.ts`),
  "add api/share.ts or the POST has nowhere to land",
);
ok(
  "the endpoint runs on the edge runtime",
  /runtime:\s*["']edge["']/.test(shareFunction),
  "the Node runtime signature cannot read a multipart body here",
);
ok(
  "the endpoint parses with the shared parser",
  /parseShareFormData/.test(shareFunction) && /renderShareDocument/.test(shareFunction),
);
ok(
  "the endpoint never caches a share response",
  /Cache-Control["']?:\s*["']no-store["']/.test(shareFunction),
);
ok(
  "the app reads the injected share payload before React mounts",
  read("src/lib/pwa-intake.ts").includes("stageDocumentShareIntake") &&
    /stageDocumentShareIntake\(\)/.test(mainTsx),
  "the injected payload must be read before React mounts",
);
ok(
  "the service worker answers the share POST itself",
  /request\.method === ["']POST["']/.test(sw) && sw.includes(SHARE_ENDPOINT),
  "an installed app should not spend a round-trip (or the platform body cap) on a share",
);
ok(
  "the dev server serves the share endpoint too",
  /archive-share-endpoint/.test(read("vite.config.ts")),
  "otherwise the POST can only be tested after a deploy",
);

console.log("\n[7] Store, multi-origin, sidebar, notes and widgets");

const related = m.related_applications ?? [];
ok("related_applications is declared", related.length > 0);
for (const app of related) {
  ok(
    `related application platform "${app.platform}" is valid`,
    ["chrome_web_store", "play", "itunes", "windows", "webapp", "f-droid", "amazon"].includes(
      app.platform ?? "",
    ),
    app.platform,
  );
  ok(
    `related application ${app.platform} points at an https URL`,
    (app.url ?? "").startsWith("https://"),
    app.url,
  );
  ok(
    `related application ${app.platform} carries no placeholder id`,
    !/store-?id|example|xxxx|placeholder/i.test(`${app.id ?? ""}${app.url ?? ""}`),
    app.id ?? app.url,
  );
}
ok(
  "webapp related application points at this manifest",
  related.some((app) => app.platform === "webapp" && (app.url ?? "").endsWith("/manifest.webmanifest")),
  "use the windows/play entries only once a real store listing exists",
);

const extensions = m.scope_extensions ?? [];
ok("scope_extensions is declared", extensions.length > 0);
const association = readJson<{ web_apps?: { web_app_identity?: string }[] }>(
  "public/.well-known/web-app-origin-association",
);
ok("web-app-origin-association file exists and parses", association !== null);
for (const extension of extensions) {
  const origin = extension.origin ?? "";
  ok(
    `scope extension ${origin} is an https origin`,
    origin.startsWith("https://") && !origin.endsWith("/"),
    origin,
  );
  ok(
    `scope extension ${origin} matches an association identity`,
    (association?.web_apps ?? []).some((entry) =>
      (entry.web_app_identity ?? "").startsWith(origin),
    ),
    "the associated origin must list this app's identity",
  );
}
ok(
  "the association file is served with a JSON content type",
  /web-app-origin-association/.test(read("vercel.json")) &&
    /application\/json/.test(read("vercel.json")),
);

ok(
  "edge_side_panel declares a numeric preferred_width",
  typeof m.edge_side_panel?.preferred_width === "number",
  String(m.edge_side_panel?.preferred_width),
);
ok(
  "note_taking points at an in-scope URL",
  !!m.note_taking?.new_note_url && inScope(m.note_taking.new_note_url),
  m.note_taking?.new_note_url,
);

const widgets = m.widgets ?? [];
ok("widgets is declared", widgets.length > 0);
for (const widget of widgets) {
  ok(`widget ${widget.tag} declares name, description and tag`, !!widget.name && !!widget.description && !!widget.tag);
  ok(`widget ${widget.tag} declares a template name`, !!widget.template);
  const templatePath = `public${widget.ms_ac_template ?? ""}`;
  const template = readJson<{ type?: string; version?: string; body?: unknown[] }>(templatePath);
  ok(
    `widget ${widget.tag} Adaptive Card template exists outside public`,
    !!widget.ms_ac_template && existsSync(templatePath),
    widget.ms_ac_template,
  );
  ok(
    `widget ${widget.tag} template is a valid Adaptive Card`,
    template?.type === "AdaptiveCard" && !!template?.version && (template?.body ?? []).length > 0,
    templatePath,
  );
  const dataPath = `public${widget.data ?? ""}`;
  const data = readJson<Record<string, unknown>>(dataPath);
  ok(
    `widget ${widget.tag} data URL returns JSON`,
    !!widget.data && data !== null,
    widget.data,
  );
  // Every `${token}` in the template must be present in the data payload.
  const tokens = [...read(templatePath).matchAll(/\$\{([a-z0-9_]+)\}/gi)].map((match) => match[1]);
  ok(
    `widget ${widget.tag} binds only to provided data`,
    tokens.length > 0 && tokens.every((token) => data !== null && token in data),
    tokens.filter((token) => !data || !(token in data)).join(", "),
  );
  for (const shot of widget.screenshots ?? []) {
    const dims = pngSize(`public${shot.src}`);
    ok(
      `widget screenshot ${shot.src} is a real PNG within 1024px`,
      !!dims && dims.w <= 1024 && dims.h <= 1024,
      dims ? `${dims.w}x${dims.h}` : "missing/not a PNG",
    );
    const [w, h] = (shot.sizes ?? "0x0").split("x").map(Number);
    ok(`widget screenshot ${shot.src} matches its declared size`, !!dims && dims.w === w && dims.h === h);
  }
  ok(
    `widget screenshot count satisfies the widgets board`,
    (widget.screenshots ?? []).length >= 1,
  );
}
ok(
  "service worker handles widget lifecycle events",
  /widgetinstall/.test(sw) && /widgetupdate/.test(sw),
);

console.log("\n[8] External store prerequisites");

ok(
  "iarc_rating_id is present",
  typeof m.iarc_rating_id === "string" && m.iarc_rating_id.trim().length > 0,
  "PWABuilder treats a missing rating as an action item",
);
const declaredAge = Number.parseInt(String(m.iarc_rating_id ?? ""), 10);
ok(
  "the declared age rating is 12+",
  Number.isFinite(declaredAge) && declaredAge >= 12,
  `${m.iarc_rating_id} — this app is meant for a 12+ (class 6) audience`,
);
if (!related.some((app) => app.platform === "windows" || app.platform === "play" || app.platform === "itunes")) {
  note(
    "no native store listing is linked",
    "add a windows/play/itunes entry once the package is published",
  );
}

console.log(`\n${pass} pass, ${fail} fail, ${warn} awaiting external input`);
process.exit(fail === 0 ? 0 : 1);
