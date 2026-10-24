/**
 * Offline Music Vault — persistent download engine.
 *
 * One downloaded track is two IndexedDB records in `archive-music-vault`:
 *
 *   meta  — id, title, artist, size, mime, origin, savedAt. Cheap to list, so
 *           the Music tab never pulls every audio Blob into memory to render
 *           the downloaded badges.
 *   blobs — the audio bytes themselves (a Blob, stored structurally by the
 *           browser, not a base64 string).
 *
 * Bytes are fetched from the app's own bucket (`music-vault` owns the URL) and
 * stored verbatim. If the bucket object is unreachable — no bucket configured
 * for this build, master not uploaded, or the device is fully offline — the
 * deterministic stem renderer writes an equivalent local file instead, so the
 * Download button always ends with something the player can replay offline.
 */

import { renderTrackStem } from "@/lib/music-render";
import { trackAssetUrl, type MusicTrack } from "@/lib/music-vault";

const DB_NAME = "archive-music-vault";
const DB_VERSION = 1;
const META_STORE = "meta";
const BLOB_STORE = "blobs";

export type DownloadOrigin = "bucket" | "bundled";

export interface DownloadedTrack {
  id: string;
  title: string;
  artist: string;
  bytes: number;
  mime: string;
  savedAt: number;
  origin: DownloadOrigin;
  durationSec: number;
}

export type DownloadPhase = "fetching" | "rendering" | "encoding" | "saving";

export interface DownloadProgress {
  phase: DownloadPhase;
  loaded: number;
  total: number | null;
}

export interface DownloadOptions {
  onProgress?: (progress: DownloadProgress) => void;
  signal?: AbortSignal;
}

interface BlobRecord {
  id: string;
  blob: Blob;
}

let dbPromise: Promise<IDBDatabase> | null = null;

function openDb(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise<IDBDatabase>((resolve, reject) => {
    if (typeof indexedDB === "undefined") {
      reject(new Error("Offline storage is unavailable in this shell"));
      return;
    }
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(META_STORE)) {
        db.createObjectStore(META_STORE, { keyPath: "id" });
      }
      if (!db.objectStoreNames.contains(BLOB_STORE)) {
        db.createObjectStore(BLOB_STORE, { keyPath: "id" });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () =>
      reject(request.error ?? new Error("Could not open the offline vault"));
    request.onblocked = () =>
      reject(new Error("The offline vault is locked by another tab"));
  });
  // A failed open must not poison every later attempt.
  dbPromise.catch(() => {
    dbPromise = null;
  });
  return dbPromise;
}

function requestResult<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () =>
      reject(request.error ?? new Error("IndexedDB request failed"));
  });
}

function transactionDone(tx: IDBTransaction): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error("IndexedDB write failed"));
    tx.onabort = () =>
      reject(tx.error ?? new Error("IndexedDB write was aborted"));
  });
}

/** Ask the OS to keep this origin's storage instead of evicting it. */
export async function requestPersistentStorage(): Promise<boolean> {
  try {
    if (typeof navigator === "undefined" || !navigator.storage?.persist) {
      return false;
    }
    if (await navigator.storage.persisted()) return true;
    return await navigator.storage.persist();
  } catch {
    return false;
  }
}

export async function listDownloads(): Promise<DownloadedTrack[]> {
  try {
    const db = await openDb();
    const tx = db.transaction(META_STORE, "readonly");
    const rows = await requestResult(
      tx.objectStore(META_STORE).getAll() as IDBRequest<DownloadedTrack[]>,
    );
    return rows.sort((a, b) => a.savedAt - b.savedAt);
  } catch {
    return [];
  }
}

export async function getDownload(id: string): Promise<DownloadedTrack | null> {
  try {
    const db = await openDb();
    const tx = db.transaction(META_STORE, "readonly");
    const row = await requestResult(
      tx.objectStore(META_STORE).get(id) as IDBRequest<
        DownloadedTrack | undefined
      >,
    );
    return row ?? null;
  } catch {
    return null;
  }
}

/**
 * Object URL for a downloaded track, or null when it was never saved.
 * The caller owns the URL and must revoke it when playback moves on.
 */
export async function createPlaybackUrl(id: string): Promise<string | null> {
  try {
    const db = await openDb();
    const tx = db.transaction(BLOB_STORE, "readonly");
    const row = await requestResult(
      tx.objectStore(BLOB_STORE).get(id) as IDBRequest<BlobRecord | undefined>,
    );
    if (!row?.blob || row.blob.size === 0) return null;
    return URL.createObjectURL(row.blob);
  } catch {
    return null;
  }
}

export async function removeDownload(id: string): Promise<void> {
  const db = await openDb();
  const tx = db.transaction([META_STORE, BLOB_STORE], "readwrite");
  tx.objectStore(META_STORE).delete(id);
  tx.objectStore(BLOB_STORE).delete(id);
  await transactionDone(tx);
}

export async function clearDownloads(): Promise<void> {
  const db = await openDb();
  const tx = db.transaction([META_STORE, BLOB_STORE], "readwrite");
  tx.objectStore(META_STORE).clear();
  tx.objectStore(BLOB_STORE).clear();
  await transactionDone(tx);
}

/** Reject an SPA/404 HTML page that answered 200 from a misconfigured bucket. */
async function assertAudioBlob(blob: Blob): Promise<void> {
  if (blob.size === 0) throw new Error("The bucket returned an empty file");
  const head = new Uint8Array(await blob.slice(0, 32).arrayBuffer());
  const text = String.fromCharCode(...head)
    .replace(/\0/g, "")
    .trimStart()
    .toLowerCase();
  if (
    text.startsWith("<!doctype") ||
    text.startsWith("<html") ||
    text.startsWith("{")
  ) {
    throw new Error("The bucket answered with a document, not an audio file");
  }
}

async function fetchBucketObject(
  track: MusicTrack,
  options: DownloadOptions,
): Promise<Blob> {
  const response = await fetch(trackAssetUrl(track), {
    signal: options.signal,
    cache: "no-store",
    credentials: "omit",
  });
  if (!response.ok) {
    throw new Error(`The bucket answered ${response.status}`);
  }

  const contentType = (
    response.headers.get("content-type") ?? ""
  ).toLowerCase();
  if (
    contentType.includes("text/html") ||
    contentType.includes("application/json")
  ) {
    throw new Error("The bucket answered with a document, not audio");
  }

  const lengthHeader = response.headers.get("content-length");
  const total = lengthHeader ? Number(lengthHeader) : null;

  if (!response.body) {
    const blob = await response.blob();
    await assertAudioBlob(blob);
    return blob;
  }

  const reader = response.body.getReader();
  // Copy into plain ArrayBuffers: BlobPart only accepts ArrayBuffer-backed
  // views, and a stream chunk may be typed as ArrayBufferLike.
  const parts: ArrayBuffer[] = [];
  let loaded = 0;
  let lastNotified = 0;

  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (!value) continue;
    parts.push(new Uint8Array(value).buffer);
    loaded += value.byteLength;
    // Coalesce progress work: one state update per ~96 KB, not per chunk.
    if (loaded - lastNotified >= 96 * 1024) {
      lastNotified = loaded;
      options.onProgress?.({ phase: "fetching", loaded, total });
    }
  }

  const blob = new Blob(parts, { type: contentType || "audio/mpeg" });
  await assertAudioBlob(blob);
  options.onProgress?.({
    phase: "fetching",
    loaded: blob.size,
    total: blob.size,
  });
  return blob;
}

/**
 * Download one track into persistent storage.
 *
 * Never leaves a half-written record behind: the Blob and its metadata are
 * committed in a single transaction after the bytes are complete.
 */
export async function downloadTrack(
  track: MusicTrack,
  options: DownloadOptions = {},
): Promise<DownloadedTrack> {
  options.onProgress?.({ phase: "fetching", loaded: 0, total: null });
  await requestPersistentStorage();

  let blob: Blob;
  let origin: DownloadOrigin;
  let durationSec = track.durationSec;

  try {
    blob = await fetchBucketObject(track, options);
    origin = "bucket";
  } catch (error) {
    if (options.signal?.aborted) throw error;
    options.onProgress?.({ phase: "rendering", loaded: 0, total: null });
    const stem = await renderTrackStem(track, {
      onPhase: (phase) =>
        options.onProgress?.({ phase, loaded: 0, total: null }),
    });
    blob = stem.blob;
    durationSec = stem.durationSec;
    origin = "bundled";
  }

  options.onProgress?.({
    phase: "saving",
    loaded: blob.size,
    total: blob.size,
  });

  const meta: DownloadedTrack = {
    id: track.id,
    title: track.title,
    artist: track.artist,
    bytes: blob.size,
    mime: blob.type || "audio/mpeg",
    savedAt: Date.now(),
    origin,
    durationSec,
  };

  const db = await openDb();
  const tx = db.transaction([META_STORE, BLOB_STORE], "readwrite");
  tx.objectStore(META_STORE).put(meta);
  tx.objectStore(BLOB_STORE).put({ id: meta.id, blob } satisfies BlobRecord);
  await transactionDone(tx);

  return meta;
}
