import {
  DEFAULT_UI,
  isUiId,
  uiById,
  UIS,
  type UiId,
} from "@/lib/uis";
import { isValidTheme, type ThemeName } from "@/lib/themes";

/**
 * Persistence for the 10 experience UIs.
 *
 * Two things are stored per UI, independently of the app-wide Settings theme:
 *
 *   - `theme`  — the palette this UI currently uses. Absent means "still on its
 *                dedicated default", so a Reset simply deletes the override.
 *   - `music`  — the per-UI background-music assignment (name, volume, loop,
 *                muted). The audio BLOB itself lives in IndexedDB
 *                (`archive-ui-music`), never in localStorage — a 4 MB track
 *                would blow the 5 MB quota and take the whole store with it.
 *
 * Everything is defensive: corrupt JSON, private mode and a missing
 * IndexedDB all fall back to defaults instead of throwing.
 */

const STORAGE_KEY = "archive.ui.state.v1";
const EVENT = "archive-ui-change";

export interface UiMusicSetting {
  name: string;
  volume: number;
  loop: boolean;
  muted: boolean;
  /** True when the member uploaded their own file for this UI. */
  custom: boolean;
  updatedAt: number;
}

export interface UiPref {
  theme?: ThemeName;
  music?: UiMusicSetting;
}

export interface UiState {
  activeUi: UiId;
  prefs: Partial<Record<UiId, UiPref>>;
}

const EMPTY: UiState = { activeUi: DEFAULT_UI, prefs: {} };

function sanitize(raw: unknown): UiState {
  if (!raw || typeof raw !== "object") return EMPTY;
  const source = raw as { activeUi?: unknown; prefs?: unknown };
  const activeUi = isUiId(typeof source.activeUi === "string" ? source.activeUi : null)
    ? (source.activeUi as UiId)
    : DEFAULT_UI;
  const prefs: Partial<Record<UiId, UiPref>> = {};
  if (source.prefs && typeof source.prefs === "object") {
    for (const ui of UIS) {
      const value = (source.prefs as Record<string, unknown>)[ui.id];
      if (!value || typeof value !== "object") continue;
      const entry = value as { theme?: unknown; music?: unknown };
      const pref: UiPref = {};
      if (typeof entry.theme === "string" && isValidTheme(entry.theme)) {
        pref.theme = entry.theme;
      }
      if (entry.music && typeof entry.music === "object") {
        const m = entry.music as Partial<UiMusicSetting>;
        if (typeof m.name === "string") {
          pref.music = {
            name: m.name,
            volume: clampVolume(m.volume),
            loop: m.loop !== false,
            muted: m.muted === true,
            custom: m.custom === true,
            updatedAt:
              typeof m.updatedAt === "number" ? m.updatedAt : Date.now(),
          };
        }
      }
      if (pref.theme || pref.music) prefs[ui.id] = pref;
    }
  }
  return { activeUi, prefs };
}

export function clampVolume(value: unknown): number {
  const n = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(n)) return 0.35;
  return Math.min(1, Math.max(0, n));
}

let cache: UiState | null = null;

export function readUiState(): UiState {
  if (cache) return cache;
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    cache = raw ? sanitize(JSON.parse(raw)) : EMPTY;
  } catch {
    cache = EMPTY;
  }
  return cache;
}

function persist(next: UiState) {
  cache = next;
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
  } catch {
    /* private mode / quota — the in-memory state still drives this session */
  }
  try {
    window.dispatchEvent(new CustomEvent(EVENT));
  } catch {
    /* non-browser */
  }
}

export function subscribeUiState(listener: () => void): () => void {
  const onChange = () => {
    cache = null;
    listener();
  };
  window.addEventListener(EVENT, onChange);
  window.addEventListener("storage", onChange);
  return () => {
    window.removeEventListener(EVENT, onChange);
    window.removeEventListener("storage", onChange);
  };
}

export function effectiveTheme(id: UiId): ThemeName {
  return readUiState().prefs[id]?.theme ?? uiById(id).defaultTheme;
}

export function setActiveUi(id: UiId) {
  const state = readUiState();
  if (state.activeUi === id) return;
  persist({ ...state, activeUi: id });
}

export function setUiThemeOverride(id: UiId, theme: ThemeName | undefined) {
  const state = readUiState();
  const pref = { ...(state.prefs[id] ?? {}) };
  if (!theme || theme === uiById(id).defaultTheme) delete pref.theme;
  else pref.theme = theme;
  const prefs = { ...state.prefs };
  if (pref.theme || pref.music) prefs[id] = pref;
  else delete prefs[id];
  persist({ ...state, prefs });
}

export function setUiMusicSetting(id: UiId, music: UiMusicSetting | undefined) {
  const state = readUiState();
  const pref = { ...(state.prefs[id] ?? {}) };
  if (music) pref.music = music;
  else delete pref.music;
  const prefs = { ...state.prefs };
  if (pref.theme || pref.music) prefs[id] = pref;
  else delete prefs[id];
  persist({ ...state, prefs });
}

/** Restore one UI to its dedicated default theme AND default music. */
export function resetUi(id: UiId) {
  const state = readUiState();
  const prefs = { ...state.prefs };
  delete prefs[id];
  persist({ ...state, prefs });
  void deleteUiMusicFile(id);
}

export function resetAllUis() {
  const state = readUiState();
  persist({ activeUi: state.activeUi, prefs: {} });
  for (const ui of UIS) void deleteUiMusicFile(ui.id);
}

/** True when this UI differs from its dedicated defaults. */
export function isUiEdited(id: UiId): boolean {
  const pref = readUiState().prefs[id];
  if (!pref) return false;
  return Boolean(pref.theme || pref.music?.custom);
}

/* ── Per-UI audio blobs (IndexedDB) ─────────────────────────────────────── */

const DB_NAME = "archive-ui-music";
const STORE = "tracks";

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === "undefined") {
      reject(new Error("IndexedDB is unavailable in this browser"));
      return;
    }
    const request = indexedDB.open(DB_NAME, 1);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE)) {
        db.createObjectStore(STORE, { keyPath: "uiId" });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () =>
      reject(request.error ?? new Error("Could not open the UI music store"));
  });
}

function tx<T>(
  mode: IDBTransactionMode,
  run: (store: IDBObjectStore) => IDBRequest<T>,
): Promise<T> {
  return openDb().then(
    (db) =>
      new Promise<T>((resolve, reject) => {
        const transaction = db.transaction(STORE, mode);
        const request = run(transaction.objectStore(STORE));
        request.onsuccess = () => resolve(request.result);
        request.onerror = () =>
          reject(request.error ?? new Error("UI music store error"));
        transaction.oncomplete = () => db.close();
        transaction.onerror = () => db.close();
      }),
  );
}

interface StoredTrack {
  uiId: string;
  name: string;
  type: string;
  blob: Blob;
  updatedAt: number;
}

/** Save an uploaded track for one UI and return its metadata. */
export async function saveUiMusicFile(
  id: UiId,
  file: File,
): Promise<UiMusicSetting> {
  const existing = readUiState().prefs[id]?.music;
  const setting: UiMusicSetting = {
    name: file.name || "Custom track",
    volume: existing?.volume ?? uiById(id).defaultVolume,
    loop: existing?.loop ?? true,
    muted: false,
    custom: true,
    updatedAt: Date.now(),
  };
  const record: StoredTrack = {
    uiId: id,
    name: setting.name,
    type: file.type || "audio/mpeg",
    blob: file,
    updatedAt: setting.updatedAt,
  };
  await tx("readwrite", (store) => store.put(record));
  setUiMusicSetting(id, setting);
  return setting;
}

/** The uploaded blob for one UI, or null when it is still on its default. */
export async function loadUiMusicFile(id: UiId): Promise<Blob | null> {
  try {
    const record = await tx<StoredTrack | undefined>("readonly", (store) =>
      store.get(id),
    );
    return record?.blob ?? null;
  } catch {
    return null;
  }
}

export async function deleteUiMusicFile(id: UiId): Promise<void> {
  try {
    await tx("readwrite", (store) => store.delete(id));
  } catch {
    /* no IndexedDB — nothing to delete */
  }
}
