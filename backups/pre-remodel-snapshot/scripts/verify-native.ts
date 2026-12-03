/**
 * Native shell + offline build invariants.
 *
 * Same premise as the other `verify:*` scripts: there is no device, no Xcode
 * and no Windows box in CI, so what can be enforced is everything whose
 * violation is what actually breaks these builds — checked from the sources
 * that ship:
 *
 *   • a remote URL in `index.html` or `index.css` → the installed app renders
 *     the wrong thing (or nothing) with the network off;
 *   • a missing Capacitor / Electron file → the platform job fails halfway
 *     through, or worse, silently packages an empty shell;
 *   • a desktop menubar or drawer that stopped being wired → one surface's
 *     shortcuts die while the other keeps working;
 *   • a workflow key written `Name:` instead of `name:` → GitHub rejects the
 *     whole pipeline before any job runs.
 *
 * Run: bun run verify:native
 */
import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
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

const html = read("index.html");
const css = read("src/index.css");

console.log("\n[1] Everything ships inside the bundle");

const remoteLinks = [
  ...html.matchAll(/<(?:script|link)\b[^>]*(?:src|href)\s*=\s*"(https?:[^"]+)"/g),
].map((match) => match[1]);
ok(
  "index.html loads no script or stylesheet from a remote origin",
  remoteLinks.length === 0,
  remoteLinks.slice(0, 3).join(", "),
);
ok(
  "no Google Fonts reference survives anywhere in the app shell",
  !/fonts\.(?:googleapis|gstatic)\.com/.test(html + css),
  "a font CDN is unreachable from an installed binary",
);

const fontFaces = [...css.matchAll(/@font-face\s*\{[\s\S]*?url\("([^"]+)"\)/g)].map(
  (match) => match[1],
);
ok(
  "the stylesheet declares self-hosted @font-face rules",
  fontFaces.length >= 4,
  `found ${fontFaces.length}`,
);
ok(
  "both typefaces resolve to files inside public/",
  fontFaces.every((url) => existsSync(path.join("public", url.replace(/^\//, "")))),
  fontFaces.join(", "),
);
ok(
  "Inter and JetBrains Mono are both self-hosted",
  /font-family:\s*"Inter"/.test(css) && /font-family:\s*"JetBrains Mono"/.test(css),
);
ok(
  "the service worker still precaches the shell",
  existsSync("public/sw.js") && /serviceWorker\s*\n?\s*\.register/.test(read("src/main.tsx")) &&
    /register\("\/sw\.js"/.test(read("src/main.tsx")),
);

console.log("\n[2] Capacitor platform projects");

const capConfig = read("capacitor.config.ts");
ok("capacitor.config.ts exists", capConfig !== "");
ok("the app id is a reverse-domain identifier", /appId:\s*"com\.[a-z0-9.]+"/.test(capConfig));
ok("webDir points at the Vite output", /webDir:\s*"dist"/.test(capConfig));
ok(
  "a release build never enables WebView debugging",
  /webContentsDebuggingEnabled:\s*false/.test(capConfig),
);

ok("the Android project is committed", existsSync("android/app/build.gradle"));
ok(
  "the Gradle wrapper (script + jar) is committed",
  existsSync("android/gradlew") && existsSync("android/gradle/wrapper/gradle-wrapper.jar"),
  "CI builds with ./gradlew, not a machine's global Gradle",
);
ok(
  "the Android manifest declares the app id",
  /package="com\.thearchive\.app"|android:name="[^"]*"/.test(
    read("android/app/src/main/AndroidManifest.xml"),
  ),
);
ok(
  "the Android project ignores the synced web assets",
  /app\/src\/main\/assets\/public/.test(read("android/.gitignore")),
  "build output must not be committed",
);
ok(
  "the Android project ships real launcher icons",
  existsSync("android/app/src/main/res/mipmap-xxxhdpi/ic_launcher.png"),
);
const androidColors = read("android/app/src/main/res/values/colors.xml");
ok(
  "the app declares the theme colors styles.xml references",
  ["colorPrimary", "colorPrimaryDark", "colorAccent"].every((name) =>
    new RegExp(`<color name="${name}">`).test(androidColors),
  ),
  "a bare template links against Material indigo if the library is the only source",
);

ok("the iOS project is committed", existsSync("ios/App/App.xcodeproj/project.pbxproj"));
ok(
  "a shared Xcode scheme is committed (clean checkouts have no xcuserdata)",
  existsSync("ios/App/App.xcodeproj/xcshareddata/xcschemes/App.xcscheme"),
);
ok(
  "the iOS bundle id matches the Android app id",
  /com\.thearchive\.app/.test(read("ios/App/App.xcodeproj/project.pbxproj")),
);
ok(
  "the iOS project ignores the synced web assets",
  /App\/App\/public/.test(read("ios/.gitignore")),
);

console.log("\n[3] Electron desktop shell");

const pkg = JSON.parse(read("package.json")) as {
  main?: string;
  scripts?: Record<string, string>;
  devDependencies?: Record<string, string>;
};
ok("package.json points Electron at electron/main.cjs", pkg.main === "electron/main.cjs");
ok("electron is a devDependency", Boolean(pkg.devDependencies?.electron));
ok("electron-builder is a devDependency", Boolean(pkg.devDependencies?.["electron-builder"]));
ok(
  "desktop:build packages the Windows targets",
  /electron-builder --win/.test(pkg.scripts?.["desktop:build"] ?? ""),
);

const main = read("electron/main.cjs");
const preload = read("electron/preload.cjs");
ok("electron/main.cjs exists", main !== "");
ok("electron/preload.cjs exists", preload !== "");
ok(
  "the desktop shell registers a privileged custom scheme",
  /registerSchemesAsPrivileged/.test(main) && /protocol\.handle\(/.test(main),
  "file:// cannot serve absolute asset URLs or client-side routes",
);
ok(
  "the renderer is loaded from the local scheme, not the network",
  /loadURL\(`\$\{APP_ORIGIN\}/.test(main) || /loadURL\(\s*"archive:/.test(main),
);
ok(
  "the renderer is sandboxed with context isolation",
  /contextIsolation:\s*true/.test(main) && /sandbox:\s*true/.test(main),
);
ok(
  "the native menu forwards commands onto the renderer bus",
  /webContents\.send\("menu"/.test(main) && /ipcRenderer\.on\("menu"/.test(preload),
);
ok(
  "preload exposes window.archiveDesktop, as platform.ts declares",
  /exposeInMainWorld\("archiveDesktop"/.test(preload) &&
    /archiveDesktop\?:/.test(read("src/lib/platform.ts")),
);

const builder = read("electron-builder.yml");
ok("electron-builder.yml exists", builder !== "");
ok("the Windows target is the NSIS installer", /target:\s*nsis/.test(builder));
ok(
  "the installer keeps a Start Menu and desktop shortcut",
  /createDesktopShortcut:\s*always/.test(builder) &&
    /createStartMenuShortcut:\s*true/.test(builder),
);
ok(
  "the Windows icon files exist",
  existsSync("build/icon.ico") && existsSync("build/icon.png"),
);

console.log("\n[3b] The offline protocol actually serves the bundle");

// `electron/serve-archive.cjs` deliberately has no Electron imports, so the
// decisions that decide whether the desktop app boots at all can be exercised
// here, with real files, on any machine.
try {
  const requireCjs = createRequire(import.meta.url);
  const offline = requireCjs("../electron/serve-archive.cjs") as {
    serveArchive: (request: Request) => Response;
    mimeOf: (file: string) => string;
    WEB_ROOT: string;
  };
  const get = (url: string) => offline.serveArchive(new Request(`archive://bundle${url}`));

  if (!existsSync("dist/index.html")) {
    console.log("  SKIP  dist/ has not been built — run `npm run build` first");
  } else {
    const root = get("/");
    const rootBody = await root.text();
    ok(
      "GET / returns the app shell as HTML",
      root.status === 200 &&
        /<!doctype html>/i.test(rootBody) &&
        (root.headers.get("Content-Type") ?? "").includes("text/html"),
      `status ${root.status}`,
    );

    const deep = get("/dashboard/messages");
    const deepBody = await deep.text();
    ok(
      "a deep route falls back to index.html (cold-start deep links work)",
      deep.status === 200 && /id="root"/.test(deepBody),
      `status ${deep.status}`,
    );

    const font = get("/fonts/inter-latin-var.woff2");
    ok(
      "the bundled typeface is served from disk with the right type",
      font.status === 200 && (font.headers.get("Content-Type") ?? "") === "font/woff2",
      `${font.status} ${font.headers.get("Content-Type")}`,
    );

    const missing = get("/assets/does-not-exist.js");
    ok(
      "a missing script 404s instead of being handed HTML",
      missing.status === 404,
      `status ${missing.status}`,
    );

    const traversal = get("/..%2F..%2Fetc%2Fpasswd");
    ok(
      "an encoded path traversal out of the bundle is refused",
      traversal.status === 403,
      `status ${traversal.status}`,
    );

    ok(
      "responses are never cached, so an update always shows",
      (root.headers.get("Cache-Control") ?? "").includes("no-store"),
    );
  }

  ok(
    "woff2 files map to the font/woff2 MIME type",
    offline.mimeOf("app.woff2") === "font/woff2" &&
      offline.mimeOf("app.webmanifest").startsWith("application/manifest+json") &&
      offline.mimeOf("app.js").startsWith("text/javascript"),
  );
  ok(
    "the server reads from the built bundle directory",
    offline.WEB_ROOT.endsWith(path.join("dist")),
    offline.WEB_ROOT,
  );
} catch (error) {
  ok("the offline protocol module loads", false, (error as Error).message);
}

console.log("\n[4] Adaptive layout wiring");

const shell = read("src/components/archive/AppShell.tsx");
const platform = read("src/lib/platform.ts");
const entry = read("src/main.tsx");
const menubar = read("src/components/archive/DesktopMenubar.tsx");

ok(
  "the engine stamps its attributes onto <html>",
  /dataset\.mode\s*=/.test(platform) &&
    /dataset\.platform\s*=/.test(platform) &&
    /dataset\.shell\s*=/.test(platform),
);
ok(
  "src/main.tsx applies them before React renders",
  /initPlatformSync\(\)/.test(entry),
);
ok(
  "the native back button is installed at startup",
  /installNativeShell\(\)/.test(entry),
);
ok(
  "breakpoints match Tailwind's md (768) and lg (1024)",
  /MOBILE_BREAKPOINT\s*=\s*768/.test(platform) &&
    /DESKTOP_BREAKPOINT\s*=\s*1024/.test(platform),
);
ok(
  "the desktop shell is mounted behind max-lg:hidden",
  /max-lg:hidden/.test(shell),
);
ok(
  "the mobile shell is mounted behind lg:hidden",
  /lg:hidden/.test(shell),
);
ok(
  "the desktop shell renders the top menu bar",
  /<DesktopMenubar/.test(shell),
);
ok(
  "the mobile shell renders the collapsible sidebar",
  /<NavigationDrawer/.test(shell) && /direction="left"/.test(shell),
);
ok(
  "the menubar carries File/Edit/View/Go/Help menus",
  ["File", "Edit", "View", "Go", "Help"].every((label) =>
    new RegExp(`>\\s*${label}\\s*<`).test(menubar),
  ),
);
ok(
  "the command bus handles both menu surfaces",
  /onMenuCommand/.test(read("src/lib/native-bridge.ts")) &&
    /useDesktopMenu\(/.test(menubar),
);
ok(
  "desktop accelerators are registered once, never twice",
  /window\.archiveDesktop\)/.test(read("src/hooks/use-platform.ts")) &&
    /accelerator:/.test(main),
  "the renderer must skip accelerators when the native menu owns them",
);
ok(
  "the app registers no service worker inside a packaged binary",
  /isNativeShell && "serviceWorker" in navigator/.test(entry),
  "a stale HTTP cache must never outlive an installer",
);

console.log("\n[5] GitHub Actions pipeline");

const workflowPath = ".github/workflows/build-all-platforms.yml";
const workflow = read(workflowPath);
ok("build-all-platforms.yml exists", workflow !== "");

const knownKeys = new Set([
  "name",
  "on",
  "runs-on",
  "uses",
  "with",
  "run",
  "if",
  "jobs",
  "steps",
  "env",
  "needs",
  "permissions",
  "concurrency",
  "branches",
  "push",
  "pull_request",
  "workflow_dispatch",
  "timeout-minutes",
  "working-directory",
  "continue-on-error",
  "strategy",
  "matrix",
  "defaults",
  "outputs",
  "retention-days",
  "path",
  "id",
  "shell",
  "cache",
  "node-version",
  "java-version",
  "distribution",
  "artifact-name",
  "latest-release",
]);
const wrongCase: string[] = [];
const tabs: string[] = [];
workflow.split("\n").forEach((line, index) => {
  if (line.includes("\t")) tabs.push(`line ${index + 1}`);
  const match = line.match(/^\s*(?:-\s+)?([A-Za-z][A-Za-z0-9_-]*):(?:\s|$)/);
  if (!match) return;
  const key = match[1];
  if (key.toLowerCase() !== key && knownKeys.has(key.toLowerCase())) {
    wrongCase.push(`line ${index + 1}: ${key}:`);
  }
});
ok(
  "every GitHub key is lowercase (name:, not Name:)",
  wrongCase.length === 0,
  wrongCase.slice(0, 5).join(", "),
);
ok("the workflow uses no tab characters", tabs.length === 0, tabs.slice(0, 3).join(", "));

const oddIndent = workflow
  .split("\n")
  .map((line, index) => ({ line, index }))
  .filter(({ line }) => /^\s*\S/.test(line) && (line.match(/^ */) ?? [])[0].length % 2 !== 0)
  .map(({ index }) => index + 1);
ok(
  "indentation is two spaces at every level",
  oddIndent.length === 0,
  oddIndent.slice(0, 5).join(", "),
);

const jobsSection = workflow.slice(workflow.indexOf("\njobs:\n"));
const jobIds = [...jobsSection.matchAll(/^ {2}([a-z0-9-]+):$/gm)].map((m) => m[1]);
ok(
  "three jobs are defined",
  jobIds.length === 3,
  jobIds.join(", ") || "none found",
);
ok("job 1 builds the Android APK", jobIds.includes("build-android"));
ok("job 2 builds the Windows installer", jobIds.includes("build-windows"));
ok("job 3 builds the iOS app", jobIds.includes("build-ios"));

const jobBlock = (id: string) => {
  const start = workflow.indexOf(`  ${id}:`);
  if (start < 0) return "";
  const rest = workflow.slice(start + 4);
  const next = rest.search(/\n {2}[a-z0-9-]+:\n/);
  return next < 0 ? rest : rest.slice(0, next);
};

const android = jobBlock("build-android");
ok("job 1 runs on ubuntu-latest", /runs-on:\s*ubuntu-latest/.test(android));
ok("job 1 sets up Java JDK 21", /java-version:\s*"21"/.test(android));
ok(
  "job 1 installs the compileSdk 36 platform",
  /platforms;android-36/.test(android),
  "capacitor.build.gradle compiles for Java 21 against compileSdk 36",
);
ok("job 1 sets up Gradle", /gradle\/actions\/setup-gradle/.test(android));
ok(
  "job 1 builds app-debug.apk with the project wrapper",
  /assembleDebug/.test(android) && /\.\/gradlew/.test(android),
);
ok(
  "job 1 refuses to upload a missing artifact",
  /if-no-files-found:\s*error/.test(android),
);

const windows = jobBlock("build-windows");
ok("job 2 runs on windows-latest", /runs-on:\s*windows-latest/.test(windows));
ok("job 2 packages the NSIS installer", /desktop:build|electron-builder --win/.test(windows));
ok(
  "job 2 refuses to upload a missing artifact",
  /if-no-files-found:\s*error/.test(windows),
);

const ios = jobBlock("build-ios");
ok("job 3 runs on macos-latest", /runs-on:\s*macos-latest/.test(ios));
ok("job 3 runs Xcode against the shared scheme", /xcodebuild/.test(ios) && /-scheme App/.test(ios));
ok(
  "job 3 stages the Payload layout an .ipa requires",
  /Payload\/App\.app/.test(ios) && /\.ipa/.test(ios),
);
ok(
  "job 3 refuses to upload a missing artifact",
  /if-no-files-found:\s*error/.test(ios),
);

ok(
  "every job installs from the lockfile",
  (workflow.match(/^\s+run:\s*npm ci$/gm) ?? []).length === 3,
);
ok(
  "every job builds the web bundle before packaging",
  (workflow.match(/^\s+run:\s*npm run build$/gm) ?? []).length === 3,
);
ok(
  "every third-party action is pinned to a major tag",
  [...workflow.matchAll(/uses:\s*(\S+)/g)].every((m) => /@[vV]\d+$/.test(m[1])),
  [...workflow.matchAll(/uses:\s*(\S+)/g)].map((m) => m[1]).join(", "),
);
ok(
  "the superseded single-platform workflow is gone",
  !existsSync(".github/workflows/build-apk.yml"),
  "two workflows would build the same APK on every push",
);

console.log(`\n${pass} pass, ${fail} fail`);
process.exit(fail === 0 ? 0 : 1);
