import { App as CapacitorApp } from "@capacitor/app";

/**
 * In-app Android update check.
 *
 * The APK is published as a public GitHub release asset, and every web build
 * writes `/app-version.json`. The installed app reads that file from the live
 * site (never from its own bundle — the packaged copy always describes the
 * running build, so it could never look newer) and compares its own
 * `versionCode` with the published one.
 *
 * Rules the callers rely on:
 *   - browsers never run this: `isAndroidApp()` is false outside the APK;
 *   - the check is cached for six hours and never awaited by the UI;
 *   - every failure is silent — no throw, no console output, no user message.
 *
 * No token is involved anywhere: release assets of a public repository are
 * downloadable by anyone.
 */

/** The public version file. Stable host, so old APKs keep finding it. */
export const APP_VERSION_URL = "https://thearchiveapp.vercel.app/app-version.json";

const CACHE_KEY = "archive.app.update.manifest.v1";
const DISMISS_KEY = "archive.app.update.dismissed.v1";
/** Six hours: one check per app start is enough, and the cache covers the rest. */
const CACHE_TTL_MS = 6 * 60 * 60 * 1000;
const FETCH_TIMEOUT_MS = 7000;

export interface AppVersionManifest {
  versionName: string;
  versionCode: number;
  buildTime?: string;
  commit?: string;
  apkUrl: string;
  releaseUrl?: string;
}

export interface OwnVersion {
  versionName: string;
  versionCode: number;
}

export interface AppUpdateState {
  current: OwnVersion;
  /** The version published on the site, or the cached copy of it. */
  latest: AppVersionManifest | null;
  updateAvailable: boolean;
  /** True when `latest` came from the cache and the refresh has not landed. */
  fromCache: boolean;
}

/** True only inside the packaged Android app (Capacitor), never in a browser. */
export function isAndroidApp(): boolean {
  try {
    const bridge = window.Capacitor;
    if (!bridge || typeof bridge.getPlatform !== "function") return false;
    if (bridge.isNativePlatform && bridge.isNativePlatform() !== true) return false;
    return bridge.getPlatform() === "android";
  } catch {
    return false;
  }
}

function readOwnVersion(info: { version?: string; build?: string }): OwnVersion {
  const code = Number.parseInt(String(info.build ?? ""), 10);
  return {
    versionName: info.version || "—",
    versionCode: Number.isFinite(code) && code > 0 ? code : 0,
  };
}

/** The running build's identity, as Android reports it to the WebView. */
export async function getOwnVersion(): Promise<OwnVersion> {
  try {
    const info = await CapacitorApp.getInfo();
    return readOwnVersion(info);
  } catch {
    return { versionName: "—", versionCode: 0 };
  }
}

function parseManifest(raw: unknown): AppVersionManifest | null {
  if (!raw || typeof raw !== "object") return null;
  const record = raw as Record<string, unknown>;
  const versionCode = Number(record.versionCode);
  const versionName = typeof record.versionName === "string" ? record.versionName : "";
  const apkUrl = typeof record.apkUrl === "string" ? record.apkUrl : "";
  if (!Number.isFinite(versionCode) || versionCode <= 0 || !apkUrl) return null;
  if (!/^https:\/\//.test(apkUrl)) return null;
  return {
    versionName: versionName || `code ${versionCode}`,
    versionCode,
    buildTime: typeof record.buildTime === "string" ? record.buildTime : undefined,
    commit: typeof record.commit === "string" ? record.commit : undefined,
    apkUrl,
    releaseUrl: typeof record.releaseUrl === "string" ? record.releaseUrl : undefined,
  };
}

interface CacheEntry {
  fetchedAt: number;
  manifest: AppVersionManifest;
}

function readCache(): CacheEntry | null {
  try {
    const raw = localStorage.getItem(CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<CacheEntry>;
    const manifest = parseManifest(parsed.manifest);
    if (!manifest || typeof parsed.fetchedAt !== "number") return null;
    return { fetchedAt: parsed.fetchedAt, manifest };
  } catch {
    return null;
  }
}

function writeCache(manifest: AppVersionManifest): void {
  try {
    localStorage.setItem(CACHE_KEY, JSON.stringify({ fetchedAt: Date.now(), manifest }));
  } catch {
    /* private mode or a full quota: the next start simply asks again */
  }
}

async function fetchManifest(): Promise<AppVersionManifest | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
  try {
    const response = await fetch(`${APP_VERSION_URL}?t=${Date.now()}`, {
      cache: "no-store",
      signal: controller.signal,
      headers: { accept: "application/json" },
    });
    if (!response.ok) return null;
    const manifest = parseManifest(await response.json());
    if (manifest) writeCache(manifest);
    return manifest;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/** One shared fetch, so two mounted surfaces never ask twice at startup. */
let inFlight: Promise<AppVersionManifest | null> | null = null;

function fetchManifestOnce(force: boolean): Promise<AppVersionManifest | null> {
  if (force) return fetchManifest();
  if (!inFlight) {
    inFlight = fetchManifest().finally(() => {
      inFlight = null;
    });
  }
  return inFlight;
}

/**
 * Compare the running app with the published version.
 *
 * Returns null outside the Android app, so a web visitor never triggers a
 * request. A cached answer is returned at once; a stale cache is refreshed in
 * the background and the caller is told which one it got.
 */
export async function checkForAppUpdate(
  options: { force?: boolean } = {},
): Promise<AppUpdateState | null> {
  if (!isAndroidApp()) return null;

  const current = await getOwnVersion();
  const cached = readCache();
  const fresh = cached !== null && Date.now() - cached.fetchedAt < CACHE_TTL_MS;

  if (fresh && !options.force) {
    return {
      current,
      latest: cached.manifest,
      updateAvailable: cached.manifest.versionCode > current.versionCode,
      fromCache: true,
    };
  }

  const latest = await fetchManifestOnce(options.force === true);
  if (!latest) {
    // Silence: a failed check changes nothing.
    return cached
      ? {
          current,
          latest: cached.manifest,
          updateAvailable: cached.manifest.versionCode > current.versionCode,
          fromCache: true,
        }
      : { current, latest: null, updateAvailable: false, fromCache: false };
  }

  return {
    current,
    latest,
    updateAvailable: latest.versionCode > current.versionCode,
    fromCache: false,
  };
}

/** A dismissed version stays dismissed until an even newer one is published. */
export function isUpdateDismissed(versionCode: number): boolean {
  try {
    return Number(localStorage.getItem(DISMISS_KEY)) === versionCode;
  } catch {
    return false;
  }
}

export function dismissUpdate(versionCode: number): void {
  try {
    localStorage.setItem(DISMISS_KEY, String(versionCode));
  } catch {
    /* nothing to remember, the banner just shows again next start */
  }
}

/**
 * Open the APK so Android downloads it.
 *
 * `_system` hands the URL to the phone's browser, which downloads the file and
 * shows the normal install prompt. The app itself never installs anything and
 * asks for no permission.
 */
/**
 * Start the newest APK download on the spot.
 *
 * Used by the update banner's button and the "About" card: an ordinary
 * anchor with a `download` attribute in a browser, and the system browser in
 * the packaged Android app (the WebView cannot save a file itself). Either way
 * the download begins with the tap — no extra page, no extra click.
 */
export function downloadApkNow(url: string): void {
  if (isAndroidApp()) {
    openApkDownload(url);
    return;
  }
  try {
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = url.split("/").pop() || "the-archive.apk";
    anchor.rel = "noopener";
    anchor.style.display = "none";
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
  } catch {
    openApkDownload(url);
  }
}

export function openApkDownload(url: string): void {
  try {
    const opened = window.open(url, "_system");
    if (!opened) window.location.assign(url);
  } catch {
    window.location.assign(url);
  }
}
