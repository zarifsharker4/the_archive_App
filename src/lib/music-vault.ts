/**
 * The Archive — Themes, Music, UI & Scaling Presets / Cloud Audio Vault.
 *
 * The 25 curated tracks below are addressed **only** through the app's own
 * audio bucket. There is deliberately no YouTube link, no third‑party stream
 * and no external CDN in this file: every entry resolves to
 * `<bucket>/<objectKey>`, and the bucket is either
 *
 *   1. the deployment's private Cloud Storage bucket, configured once at build
 *      time with `VITE_MUSIC_BUCKET_URL` (e.g. `https://audio.thearchive.app`),
 *      or
 *   2. the same-origin vault mount (`/audio/vault`), which every native shell
 *      and the PWA serve from their own packaged assets.
 *
 * Playback never depends on (1) being configured: `music-store` persists the
 * bytes locally on download, and renders an offline stem from the per-track
 * seed when the bucket object is not reachable, so the Download button and
 * offline playback work in a fully disconnected install.
 */

export type MusicMood = "ambient" | "cinematic" | "lofi" | "synthwave";

export interface MusicTrack {
  /** Stable slug — IndexedDB key, Media Session id and bucket object stem. */
  id: string;
  /** Catalogue title, exactly as curated. */
  title: string;
  artist: string;
  /** Object key inside the Archive audio bucket. Never an external URL. */
  objectKey: string;
  /** Catalogue runtime of the cloud master, in seconds. */
  durationSec: number;
  mood: MusicMood;
  /** Two-stop gradient used by the card artwork and the player accent. */
  palette: [string, string];
  /** Deterministic seed for the bundled offline stem renderer. */
  seed: number;
  bpm: number;
  /** Freeform liner notes set by the Dungeon Master, when one exists. */
  info?: string;
  /** Server upload time (ms) for owner-added tracks; absent in the catalogue. */
  uploadedAt?: number;
}

export const MUSIC_TRACKS: MusicTrack[] = [
  {
    id: "kids",
    title: "Kids",
    artist: "Kyle Dixon & Michael Stein",
    objectKey: "01-kids.mp3",
    durationSec: 307,
    mood: "cinematic",
    palette: ["#ff2d3f", "#3a0508"],
    seed: 101,
    bpm: 84,
  },
  {
    id: "eulogy",
    title: "Eulogy",
    artist: "Kyle Dixon & Michael Stein",
    objectKey: "02-eulogy.mp3",
    durationSec: 268,
    mood: "cinematic",
    palette: ["#ff6b35", "#1a0b06"],
    seed: 102,
    bpm: 76,
  },
  {
    id: "love-story-golden-brown",
    title: "Love Story x Golden Brown (Instrumental Mashup)",
    artist: "Instrumental Mashup",
    objectKey: "03-love-story-golden-brown.mp3",
    durationSec: 232,
    mood: "lofi",
    palette: ["#f0b072", "#2c1a12"],
    seed: 103,
    bpm: 92,
  },
  {
    id: "chamber-of-reflection",
    title: "Chamber of Reflection (Instrumental)",
    artist: "Mac DeMarco",
    objectKey: "04-chamber-of-reflection.mp3",
    durationSec: 294,
    mood: "lofi",
    palette: ["#9fd8cb", "#122b28"],
    seed: 104,
    bpm: 68,
  },
  {
    id: "homage",
    title: "Homage (Instrumental)",
    artist: "Mild High Club",
    objectKey: "05-homage.mp3",
    durationSec: 208,
    mood: "lofi",
    palette: ["#d9c3a2", "#2b2118"],
    seed: 105,
    bpm: 82,
  },
  {
    id: "school-rooftop",
    title: "School Rooftop (Lofi)",
    artist: "Hisohkah",
    objectKey: "06-school-rooftop.mp3",
    durationSec: 196,
    mood: "lofi",
    palette: ["#8fb3ff", "#141b2e"],
    seed: 106,
    bpm: 78,
  },
  {
    id: "fallen-down",
    title: "Fallen Down",
    artist: "Toby Fox",
    objectKey: "07-fallen-down.mp3",
    durationSec: 178,
    mood: "ambient",
    palette: ["#c8b6ff", "#1b1430"],
    seed: 107,
    bpm: 68,
  },
  {
    id: "warm-nights",
    title: "Warm Nights",
    artist: "Xori",
    objectKey: "08-warm-nights.mp3",
    durationSec: 224,
    mood: "synthwave",
    palette: ["#ff9a62", "#2a0f1f"],
    seed: 108,
    bpm: 96,
  },
  {
    id: "resonance",
    title: "Resonance",
    artist: "HOME",
    objectKey: "09-resonance.mp3",
    durationSec: 272,
    mood: "synthwave",
    palette: ["#59e1ff", "#0b1b33"],
    seed: 109,
    bpm: 100,
  },
  {
    id: "running-up-that-hill",
    title: "Running Up That Hill (Synthwave Instrumental Cover)",
    artist: "Synthwave Cover",
    objectKey: "10-running-up-that-hill.mp3",
    durationSec: 286,
    mood: "synthwave",
    palette: ["#ff2079", "#1a0724"],
    seed: 110,
    bpm: 108,
  },
  {
    id: "stranger-things-theme",
    title: "Stranger Things Main Theme",
    artist: "Kyle Dixon & Michael Stein",
    objectKey: "11-stranger-things-theme.mp3",
    durationSec: 111,
    mood: "synthwave",
    palette: ["#ff3b3b", "#180205"],
    seed: 111,
    bpm: 100,
  },
  {
    id: "time-window",
    title: "Time Window",
    artist: "Kyle Dixon & Michael Stein",
    objectKey: "12-time-window.mp3",
    durationSec: 242,
    mood: "ambient",
    palette: ["#7fd1ae", "#0a1f18"],
    seed: 112,
    bpm: 72,
  },
  {
    id: "memory-boy",
    title: "Memory Boy (Instrumental)",
    artist: "Instrumental",
    objectKey: "13-memory-boy.mp3",
    durationSec: 254,
    mood: "synthwave",
    palette: ["#c084fc", "#190a2b"],
    seed: 113,
    bpm: 94,
  },
  {
    id: "resonance-slowed",
    title: "Vaporwave / Resonance Slowed + Reverb",
    artist: "HOME",
    objectKey: "14-resonance-slowed.mp3",
    durationSec: 330,
    mood: "ambient",
    palette: ["#5eead4", "#0a1e22"],
    seed: 114,
    bpm: 70,
  },
  {
    id: "reflections",
    title: "Reflections",
    artist: "Toshifumi Hinata",
    objectKey: "15-reflections.mp3",
    durationSec: 262,
    mood: "ambient",
    palette: ["#fcd5ce", "#26161a"],
    seed: 115,
    bpm: 64,
  },
  {
    id: "memory-reboot",
    title: "Memory Reboot (Slowed Instrumental)",
    artist: "VØJ, Narvent",
    objectKey: "16-memory-reboot.mp3",
    durationSec: 288,
    mood: "synthwave",
    palette: ["#818cf8", "#0e1130"],
    seed: 116,
    bpm: 104,
  },
  {
    id: "tears-in-rain",
    title: "Blade Runner 2049 Synthesis (Tears in Rain)",
    artist: "Blade Runner 2049",
    objectKey: "17-tears-in-rain.mp3",
    durationSec: 318,
    mood: "cinematic",
    palette: ["#fbbf24", "#241505"],
    seed: 117,
    bpm: 60,
  },
  {
    id: "dark-beach",
    title: "Dark Beach (Instrumental)",
    artist: "Pastel Ghost",
    objectKey: "18-dark-beach.mp3",
    durationSec: 226,
    mood: "synthwave",
    palette: ["#f472b6", "#1c0714"],
    seed: 118,
    bpm: 98,
  },
  {
    id: "midnight-city",
    title: "Midnight City (Synthwave Instrumental)",
    artist: "Synthwave Instrumental",
    objectKey: "19-midnight-city.mp3",
    durationSec: 244,
    mood: "synthwave",
    palette: ["#22d3ee", "#071a2c"],
    seed: 119,
    bpm: 112,
  },
  {
    id: "after-dark",
    title: "After Dark (Slowed Instrumental)",
    artist: "Mr.Kitty",
    objectKey: "20-after-dark.mp3",
    durationSec: 292,
    mood: "synthwave",
    palette: ["#a78bfa", "#120a24"],
    seed: 120,
    bpm: 88,
  },
  {
    id: "jane",
    title: "Jane",
    artist: "Kyle Dixon & Michael Stein",
    objectKey: "21-jane.mp3",
    durationSec: 198,
    mood: "cinematic",
    palette: ["#fb7185", "#240a10"],
    seed: 121,
    bpm: 74,
  },
  {
    id: "biting-bullet",
    title: "Biting Bullet (Instrumental)",
    artist: "Instrumental",
    objectKey: "22-biting-bullet.mp3",
    durationSec: 216,
    mood: "synthwave",
    palette: ["#f59e0b", "#221204"],
    seed: 122,
    bpm: 102,
  },
  {
    id: "paro",
    title: "Paro (Instrumental Synthwave)",
    artist: "Instrumental Synthwave",
    objectKey: "23-paro.mp3",
    durationSec: 236,
    mood: "synthwave",
    palette: ["#34d399", "#04211a"],
    seed: 123,
    bpm: 106,
  },
  {
    id: "stereo-love",
    title: "Stereo Love (Slowed Lofi Instrumental)",
    artist: "Lofi Instrumental",
    objectKey: "24-stereo-love.mp3",
    durationSec: 248,
    mood: "lofi",
    palette: ["#fbbf24", "#241a06"],
    seed: 124,
    bpm: 90,
  },
  {
    id: "id-rather-sleep",
    title: "ID Rather Sleep (Lofi Instrumental)",
    artist: "Kero Kero Bonito",
    objectKey: "25-id-rather-sleep.mp3",
    durationSec: 205,
    mood: "lofi",
    palette: ["#fda4af", "#2a0f18"],
    seed: 125,
    bpm: 80,
  },
];

/** Filter buckets for the Music tab. Order is the display order. */
export const MUSIC_MOODS: { id: MusicMood; label: string }[] = [
  { id: "ambient", label: "Ambient" },
  { id: "cinematic", label: "Cinematic" },
  { id: "lofi", label: "Lofi" },
  { id: "synthwave", label: "Synthwave" },
];

/**
 * Cloud bucket root.
 *
 * `VITE_MUSIC_BUCKET_URL` is the deployment's private audio bucket. When it is
 * absent, every track resolves inside the packaged bundle at `/audio/vault`,
 * which is still "the app's own bucket mount" — just served by the shell
 * instead of object storage. No environment value ever becomes an external
 * third-party link: it is a base URL for our own object keys.
 */
const RAW_BUCKET = (import.meta.env.VITE_MUSIC_BUCKET_URL ?? "").trim();
export const MUSIC_BUCKET_BASE = RAW_BUCKET.replace(/\/+$/, "");
export const MUSIC_BUCKET_MOUNT = "/audio/vault";
export const MUSIC_BUCKET_IS_REMOTE = /^https?:\/\//i.test(MUSIC_BUCKET_BASE);

/**
 * Cloud masters, resolved from Convex Storage (`convex/music.ts`).
 *
 * The deployment is the source of truth: whichever catalogue ids have a real
 * uploaded master get a signed storage URL here, and `trackAssetUrl` prefers it
 * over the build-time bucket. That is what makes the *correct* track play on
 * every device instead of a generated stem or an unrelated default.
 *
 * Kept module-level (not React state) because the download engine, the ambient
 * bed and the background player all resolve URLs outside a component tree.
 */
const cloudUrls = new Map<string, string>();

/** Replace the known cloud masters. Returns true when anything changed. */
export function setCloudTrackUrls(
  rows: readonly { trackId: string; url: string | null }[],
): boolean {
  let changed = false;
  const next = new Map<string, string>();
  for (const row of rows) {
    if (!row.url) continue;
    next.set(row.trackId, row.url);
  }
  if (next.size !== cloudUrls.size) changed = true;
  for (const [id, url] of next) {
    if (cloudUrls.get(id) !== url) changed = true;
  }
  cloudUrls.clear();
  for (const [id, url] of next) cloudUrls.set(id, url);
  return changed;
}

/** The cloud master for a catalogue id, when one has been uploaded. */
export function cloudTrackUrl(id: string): string | null {
  return cloudUrls.get(id) ?? null;
}

/** How many catalogue tracks currently have a real cloud master. */
export function cloudTrackCount(): number {
  return cloudUrls.size;
}

/**
 * The track the ambient bed plays when the user has not chosen one.
 *
 * It is the first entry of the *official* catalogue, never an arbitrary
 * third-party stream — that default was why unrelated music used to play
 * everywhere.
 */
export const DEFAULT_AMBIENT_TRACK_ID = MUSIC_TRACKS[0]?.id ?? "kids";

/**
 * The ambient bed's default source.
 *
 * An owner-uploaded master wins, then the catalogue's own default master, then
 * the ambient loop that ships inside the repo (`public/audio/ambient-drone.mp3`)
 * — never a third-party stream and never a synthesised drone, which is what used
 * to make unrelated music appear everywhere.
 */
export const BUNDLED_AMBIENT_TRACK = "/audio/ambient-drone.mp3";

export function defaultAmbientTrackUrl(): string {
  // 1. A track the owner uploaded from inside the app, newest first. A master
  //    the owner deliberately added is a stronger signal for the bed than the
  //    fixed catalogue default, so it outranks `kids.mp3` when both exist.
  //    `customTrackList()` is ordered by the server's upload timestamp, so
  //    "newest" is the most recently uploaded file, not the largest id.
  const uploaded = customTrackList().find(
    (track) => !isTrackRemoved(track.id) && cloudTrackUrl(track.id),
  );
  if (uploaded) return cloudTrackUrl(uploaded.id) as string;

  // 2. The catalogue's own default master, when the owner uploaded one — but
  //    never a track the Master deleted from the vault.
  const defaultMaster = cloudTrackUrl(DEFAULT_AMBIENT_TRACK_ID);
  if (defaultMaster && !isTrackRemoved(DEFAULT_AMBIENT_TRACK_ID)) {
    return defaultMaster;
  }

  // 2b. Any other catalogue master the owner uploaded, in catalogue order.
  const otherMaster = MUSIC_TRACKS.filter(
    (track) => !isTrackRemoved(track.id),
  )
    .map((track) => cloudTrackUrl(track.id))
    .find((url): url is string => Boolean(url));
  if (otherMaster) return otherMaster;

  // 3. The loop packaged inside the app, so a build with no masters still has
  //    one predictable, first-party source.
  return BUNDLED_AMBIENT_TRACK;
}

/**
 * Full URL for a track's audio: its cloud master first, then the configured
 * bucket mount. Always an address the app itself controls.
 */
export function trackAssetUrl(track: MusicTrack): string {
  const cloud = cloudTrackUrl(track.id);
  if (cloud) return cloud;
  return `${MUSIC_BUCKET_BASE || MUSIC_BUCKET_MOUNT}/${track.objectKey}`;
}

export function findTrack(id: string | null | undefined): MusicTrack | null {
  if (!id) return null;
  const base =
    MUSIC_TRACKS.find((track) => track.id === id) ?? customTracks.get(id) ?? null;
  return base ? applyTrackOverride(base) : null;
}

export function trackIndex(id: string): number {
  return MUSIC_TRACKS.findIndex((track) => track.id === id);
}

/**
 * Every playable track, in vault order: the curated catalogue first, then the
 * Dungeon Master's uploaded tracks.
 *
 * This — not `MUSIC_TRACKS` — is what the player steps through. The catalogue
 * alone was why a newly uploaded custom track was never reached by Next, Loop
 * or auto-advance: playback fell straight back to catalogue track #1 ("Kids"),
 * which is exactly the "it still plays the default track" report.
 */
export function allMusicTracks(): MusicTrack[] {
  return buildTrackList();
}

/** The next/previous track in registry order, wrapping at both ends. */
export function siblingTrack(id: string, direction: 1 | -1): MusicTrack | null {
  const list = allMusicTracks();
  if (list.length === 0) return null;
  const index = list.findIndex((track) => track.id === id);
  if (index < 0) return list[0];
  const next = (index + direction + list.length) % list.length;
  return list[next];
}

/**
 * Dungeon Master-added tracks (`custom-…` ids, see `convex/music.ts`).
 *
 * The catalogue above is fixed at build time, but the Music Vault must accept
 * new uploads and delete them again, live. Those rows arrive through the
 * reactive `music.list` query with their metadata stored server-side, so the
 * registry below turns each row into a regular `MusicTrack`-shaped object that
 * the player, the download engine and this tab all treat like any catalogue
 * track — the artist's field name and title line render the same, `trackAssetUrl`
 * resolves to the stored cloud master, and offline-capable playback comes out
 * of the same code path.
 *
 * Kept outside React state for the same reason the other module-level maps
 * are: the background player resolves sources outside the component tree.
 */
const customTracks = new Map<string, MusicTrack>();

/** Shape of one custom row as returned by `music.list`. */
export interface CustomTrackRow {
  trackId: string;
  bytes: number;
  /** Server-side upload timestamp, used to order owner-added tracks. */
  uploadedAt?: number;
  custom?: boolean;
  title?: string;
  artist?: string;
  mood?: string;
  bpm?: number;
  durationSec?: number;
}

/** Deterministic gradient pairs reused between card palettes. */
const CUSTOM_PALETTES: [string, string][] = [
  ["#00c2b8", "#0b2a2a"],
  ["#8f7bd6", "#14103a"],
  ["#ff5f6d", "#3a0a12"],
  ["#f0b072", "#2c1a12"],
  ["#6ba3ff", "#081a33"],
];

/** Tiny deterministic hash so every custom track gets stable art + stem seed. */
function hashId(id: string): number {
  let hash = 7;
  for (let i = 0; i < id.length; i++) hash = (hash * 31 + id.charCodeAt(i)) >>> 0;
  return hash;
}

/**
 * Sync the custom registry with a fresh `music.list` payload. Rows are
 * removed when they leave the cloud (the Master deleted them), so the vault
 * counter and the card grid react instantly across devices.
 */
export function registerCustomTracks(rows: readonly CustomTrackRow[]): void {
  const seen = new Set<string>();
  for (const row of rows) {
    if (!row.custom || !row.trackId) continue;
    seen.add(row.trackId);
    const seed = 101 + (hashId(row.trackId) % 900);
    const mood = (row.mood ?? "ambient") as MusicMood;
    customTracks.set(row.trackId, {
      id: row.trackId,
      title: row.title ?? row.trackId,
      artist: row.artist ?? "Archive Vault",
      objectKey: `${row.trackId}.mp3`,
      // The row's own runtime wins; the byte count is else a rough
      // 24 kB/s estimate that is good enough for a progress bar.
      durationSec:
        row.durationSec && row.durationSec > 0
          ? Math.round(row.durationSec)
          : Math.max(30, Math.round((row.bytes ?? 0) / 24_000)),
      mood,
      palette: CUSTOM_PALETTES[hashId(row.trackId) % CUSTOM_PALETTES.length],
      seed,
      bpm: row.bpm && row.bpm > 0 ? Math.round(row.bpm) : 90,
      uploadedAt: row.uploadedAt,
    });
  }
  for (const id of [...customTracks.keys()]) {
    if (!seen.has(id)) customTracks.delete(id);
  }
}

/**
 * Dungeon Master overrides on top of the vault.
 *
 * Renames, corrected artists, liner notes and deletions live server-side (see
 * `music.overrides` in `convex/music.ts`) and are applied at read time, so the
 * curated catalogue and the stored masters are never rewritten. Kept outside
 * React state for the same reason the other module maps are: the player and
 * Media Session resolve tracks outside the component tree.
 */
const trackOverrides = new Map<string, TrackOverride>();

/** Catalogue ids the Master removed from every client's vault. */
const removedTrackIds = new Set<string>();

export interface TrackOverride {
  trackId: string;
  title?: string;
  artist?: string;
  info?: string;
  mood?: string;
  bpm?: number;
  durationSec?: number;
  removed: boolean;
}

/** Shape of one override row as returned by `music.overrides`. */
export interface TrackOverrideRow {
  trackId: string;
  title?: string;
  artist?: string;
  info?: string;
  mood?: string;
  bpm?: number;
  durationSec?: number;
  removed?: boolean;
}

/** Apply the Master's edits (if any) to a track before it is rendered. */
function applyTrackOverride(track: MusicTrack): MusicTrack {
  const override = trackOverrides.get(track.id);
  if (!override) return track;
  return {
    ...track,
    title: override.title ?? track.title,
    artist: override.artist ?? track.artist,
    info: override.info ?? track.info,
    mood: (override.mood as MusicMood | undefined) ?? track.mood,
    bpm: override.bpm ?? track.bpm,
    durationSec: override.durationSec ?? track.durationSec,
  };
}

/**
 * Sync the override registry with a fresh `music.overrides` payload.
 *
 * Rows are replaced wholesale each time, so clearing an edit server-side (or a
 * restore) is reflected without a reload, and a removed track disappears from
 * every list built by this module.
 */
export function registerTrackOverrides(
  rows: readonly TrackOverrideRow[],
): void {
  trackOverrides.clear();
  removedTrackIds.clear();
  for (const row of rows) {
    if (!row.trackId) continue;
    trackOverrides.set(row.trackId, {
      trackId: row.trackId,
      title: row.title,
      artist: row.artist,
      info: row.info,
      mood: row.mood,
      bpm: row.bpm,
      durationSec: row.durationSec,
      removed: row.removed === true,
    });
    if (row.removed === true) removedTrackIds.add(row.trackId);
  }
}

/** True when the Master deleted this track from the vault. */
export function isTrackRemoved(id: string): boolean {
  return removedTrackIds.has(id);
}

/** Curated catalogue + owner-added tracks, minus anything deleted. */
function buildTrackList(): MusicTrack[] {
  return [
    ...MUSIC_TRACKS.filter((track) => !removedTrackIds.has(track.id)),
    ...customTrackList().filter((track) => !removedTrackIds.has(track.id)),
  ];
}

/**
 * Tracks the owner added from inside the app, newest upload first.
 *
 * Ordering uses the server's `uploadedAt`, not the id string: ids are generated
 * client-side (`custom-<slug>-<random>`), so comparing them never told us which
 * master was actually newest. The id is only a deterministic tie-breaker.
 */
export function customTrackList(): MusicTrack[] {
  return [...customTracks.values()]
    .map(applyTrackOverride)
    .sort(
      (a, b) =>
        (b.uploadedAt ?? 0) - (a.uploadedAt ?? 0) || a.id.localeCompare(b.id),
    );
}

/** Total tracks the vault advertises: catalogue + owner-added, minus deleted. */
export function totalTrackCount(): number {
  return buildTrackList().length;
}
export function formatRuntime(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds <= 0) return "--:--";
  const total = Math.round(seconds);
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const rest = total % 60;
  if (hours > 0) {
    return `${hours}:${String(minutes).padStart(2, "0")}:${String(rest).padStart(2, "0")}`;
  }
  return `${minutes}:${String(rest).padStart(2, "0")}`;
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 MB";
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/** Total catalogue runtime, used in the vault header. */
export const MUSIC_TOTAL_RUNTIME = MUSIC_TRACKS.reduce(
  (sum, track) => sum + track.durationSec,
  0,
);
