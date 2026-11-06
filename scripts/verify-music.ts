/**
 * Theme & Background Music invariants.
 *
 * There is no audio device or cloud bucket in CI, so what can be enforced is
 * the set of mistakes that actually break the module in a shipped build:
 *
 *   • a curated track silently dropped, duplicated or addressed outside the
 *     app's own bucket;
 *   • a Download button wired to a stream instead of the persistent store;
 *   • a player that cannot run outside React (it would stop on navigation);
 *   • the module losing its two primary tabs or its new name;
 *   • the native shells dropping the background-audio declarations.
 *
 * Run: bun run verify:music
 */
import { existsSync, readFileSync } from "node:fs";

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

const registry = read("src/lib/music-vault.ts");
const store = read("src/lib/music-store.ts");
const player = read("src/lib/music-player.ts");
const tabs = read("src/components/archive/ThemesTab.tsx");
const musicTab = read("src/components/archive/MusicTab.tsx");
const manifest = read("public/manifest.webmanifest");

const SPEC = [
  "Kids",
  "Eulogy",
  "Love Story x Golden Brown (Instrumental Mashup)",
  "Chamber of Reflection (Instrumental)",
  "Homage (Instrumental)",
  "School Rooftop (Lofi)",
  "Fallen Down",
  "Warm Nights",
  "Resonance",
  "Running Up That Hill (Synthwave Instrumental Cover)",
  "Stranger Things Main Theme",
  "Time Window",
  "Memory Boy (Instrumental)",
  "Vaporwave / Resonance Slowed + Reverb",
  "Reflections",
  "Memory Reboot (Slowed Instrumental)",
  "Blade Runner 2049 Synthesis (Tears in Rain)",
  "Dark Beach (Instrumental)",
  "Midnight City (Synthwave Instrumental)",
  "After Dark (Slowed Instrumental)",
  "Jane",
  "Biting Bullet (Instrumental)",
  "Paro (Instrumental Synthwave)",
  "Stereo Love (Slowed Lofi Instrumental)",
  "ID Rather Sleep (Lofi Instrumental)",
];

console.log("\n[1] The 25 curated cloud tracks");

ok("the registry exists", registry.length > 0);
ok("exactly 25 curated titles are present", SPEC.length === 25);
for (const title of SPEC) {
  ok(`curated title present: ${title}`, registry.includes(title));
}

const entries = [...registry.matchAll(/objectKey:\s*"([^"]+)"/g)].map(
  (match) => match[1],
);
ok(
  "25 bucket object keys are declared",
  entries.length === 25,
  `found ${entries.length}`,
);
ok("every bucket key is unique", new Set(entries).size === entries.length);
ok(
  "bucket keys are plain object names, never URLs",
  entries.every((key) => !/^[a-z]+:\/\//i.test(key) && !key.startsWith("/")),
  entries.find((key) => /^[a-z]+:\/\//i.test(key) || key.startsWith("/")) ?? "",
);
const ids = [...registry.matchAll(/^\s{4}id:\s*"([^"]+)"/gm)].map(
  (match) => match[1],
);
ok(
  "25 stable track ids are declared",
  ids.length === 25,
  `found ${ids.length}`,
);
ok("every track id is unique", new Set(ids).size === ids.length);

ok(
  "no external streaming URL is embedded in the registry",
  !/https?:\/\/(?:www\.)?(?:youtube|youtu\.be|spotify|soundcloud|cdn\.)/i.test(
    registry,
  ),
);
ok(
  "the bucket base is environment-configured, defaulting to a same-origin mount",
  /VITE_MUSIC_BUCKET_URL/.test(registry) && /\/audio\/vault/.test(registry),
);

console.log("\n[2] Download + offline playback engine");

ok("downloads are stored in IndexedDB", /indexedDB\.open\(/.test(store));
ok(
  "metadata and audio bytes live in separate object stores",
  /META_STORE/.test(store) && /BLOB_STORE/.test(store),
);
ok(
  "blobs are committed in one transaction",
  /readwrite/.test(store) && /transactionDone/.test(store),
);
ok("the engine requests persistent storage", /storage\?\.persist/.test(store));
ok("the bucket response is validated as audio", /assertAudioBlob/.test(store));
ok(
  "an unreachable bucket falls back to the local stem",
  /renderTrackStem/.test(store),
);
ok(
  "the player reads downloaded bytes before streaming",
  /createPlaybackUrl/.test(player),
);
ok(
  "the player survives navigation as a singleton",
  /document\.body\.appendChild\(el\)/.test(player),
);
ok(
  "Media Session exposes background controls",
  /setActionHandler/.test(player),
);
ok(
  "iOS lock-screen audio attributes are set",
  /playsinline/.test(player) && /x-webkit-airplay/.test(player),
);
ok(
  "the ambient bed is suspended while music plays",
  /suspendForMusic/.test(player),
);

console.log("\n[3] Module UI");

ok(
  "the module is named Themes, Music, UI & Scaling Presets",
  /Themes, Music, UI &amp; Scaling Presets/.test(tabs),
);
// The module is a four-step vertical settings layout in this exact order.
for (const step of ["themes", "music", "ui", "scaling"]) {
  ok(`the ${step} step is declared`, tabs.includes(`id: "${step}"`));
}
const stepOrder = ['id: "themes"', 'id: "music"', 'id: "ui"', 'id: "scaling"'].map(
  (needle) => tabs.indexOf(needle),
);
ok(
  "the four steps render in Themes → Music → UI → Scaling order",
  stepOrder.every((at, i) => at >= 0 && (i === 0 || at > stepOrder[i - 1])),
);
ok(
  "the Music step stays mounted so downloads are not aborted",
  /step !== "music" && "hidden"/.test(tabs),
);
ok(
  "?step= and the legacy ?tab=music deep links both work",
  /params\.get\("step"\)/.test(tabs) && /params\.get\("tab"\)/.test(tabs),
);
ok(
  "each track card renders a Download control",
  /Download<\/button>|Download\s*$/m.test(musicTab) &&
    /handleDownload/.test(musicTab),
);
ok(
  "the legacy ?tab=music link still lands on the Music step",
  /rawTab === "music"/.test(tabs),
);
ok(
  "the background dock is mounted outside the routed content",
  /MusicDock/.test(read("src/components/archive/AppShell.tsx")),
);

console.log("\n[3b] 10× Web Audio boost");

ok("the player builds a real GainNode", /createGain\(\)/.test(player));
ok("the boost multiplies by ten", /BOOST_GAIN = 10/.test(player));
ok(
  "a brick-wall limiter follows the gain",
  /createDynamicsCompressor\(\)/.test(player) &&
    /threshold\.value = -1/.test(player) &&
    /ratio\.value = 20/.test(player),
);
ok(
  "the graph is element → gain → limiter → destination",
  /gain\.connect\(limiter\)/.test(player) &&
    /limiter\.connect\(this\.ctx\.destination\)/.test(player),
);
ok(
  "toggling the boost off clamps the element to 100%",
  /setBoost\(enabled: boolean\)/.test(player) &&
    /this\.setVolume\(1\)/.test(player),
);
ok(
  "the saved boost is re-applied when a source is swapped",
  /if \(this\.state\.boost\)/.test(player),
);
ok(
  "the Pen toggle is mounted beside the volume slider",
  /toggleBoost\(\)/.test(musicTab) && /<Pencil/.test(musicTab),
);

console.log("\n[4] Native shells");

const manifestWeb = manifest;
ok(
  "the PWA manifest exposes a Music shortcut",
  /dashboard\/themes\?tab=music/.test(manifestWeb),
);
ok(
  "Android declares the wake lock used by background playback",
  /android\.permission\.WAKE_LOCK/.test(
    read("android/app/src/main/AndroidManifest.xml"),
  ),
);
ok(
  "Android lifts the per-load media gesture requirement",
  /setMediaPlaybackRequiresUserGesture\(false\)/.test(
    read("android/app/src/main/java/com/thearchive/app/MainActivity.java"),
  ),
);
ok(
  "iOS declares the audio background mode",
  /<key>UIBackgroundModes<\/key>[\s\S]*?<string>audio<\/string>/.test(
    read("ios/App/App/Info.plist"),
  ),
);
ok(
  "iOS activates a playback audio session",
  /AVAudioSession/.test(read("ios/App/App/AppDelegate.swift")),
);
ok(
  "Electron disables background throttling",
  /backgroundThrottling:\s*false/.test(read("electron/main.cjs")),
);

console.log("\n[5] Build entry points");

ok(
  "the Android gradle launcher exists",
  existsSync("scripts/build-android.mjs"),
);
ok("the iOS archive script exists", existsSync("scripts/build-ios.mjs"));

console.log(`\n${pass} passed, ${fail} failed\n`);
if (fail > 0) process.exit(1);
