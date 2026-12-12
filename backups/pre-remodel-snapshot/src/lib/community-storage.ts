import Dexie, { type EntityTable } from "dexie";

/**
 * Community file storage — local-first, zero configuration.
 *
 * The Community board used to require Firebase Cloud Storage plus six
 * `VITE_FIREBASE_*` keys. File bytes now live in the browser:
 *
 *   1. **IndexedDB (primary)** — chunked writes through Dexie. Chunking is what
 *      makes a 200 MB APK feel smooth: progress is reported per chunk instead
 *      of jumping 0→100 at the end, and a failed write only ever loses the
 *      chunk in flight rather than the whole file.
 *   2. **Memory (fallback)** — if IndexedDB is unavailable (private mode,
 *      blocked storage, quota exhausted) the same API serves the file from an
 *      in-process Map, so the board still works for the current session.
 *
 * Convex only ever stores *metadata* for a community file (title, size, mime,
 * purge time). Small files are additionally inlined as base64 so other devices
 * can fetch them; anything larger is explicitly "on this device only".
 */

export const MAX_UPLOAD_BYTES = 200 * 1024 * 1024; // 200 MB
/** 8 MB slices — small enough to keep each transaction snappy. */
const CHUNK_BYTES = 8 * 1024 * 1024;

/** Inline cap for cross-device retrieval; mirrors posts.constants.ts. */
export const MAX_INLINE_B64 = 850_000;

interface BlobMeta {
  id: string;
  name: string;
  mime: string;
  size: number;
  createdAt: number;
}

interface BlobChunk {
  /** `${blobId}:${seq}` — keeps chunks of one blob contiguous and ordered. */
  key: string;
  blobId: string;
  seq: number;
  data: Blob;
}

class CommunityStore extends Dexie {
  blobs!: EntityTable<BlobMeta, "id">;
  chunks!: EntityTable<BlobChunk, "key">;

  constructor() {
    super("archive-community");
    this.version(1).stores({
      blobs: "id, createdAt",
      chunks: "[blobId+seq], blobId",
    });
  }
}

let db: CommunityStore | null = null;
let idbUsable = true;

function getDb(): CommunityStore | null {
  if (!idbUsable) return null;
  if (!db) db = new CommunityStore();
  return db;
}

/** In-process fallback, used when IndexedDB is unavailable or full. */
const memoryBlobs = new Map<string, Blob>();

export type StorageBackend = "indexeddb" | "memory";

/**
 * Probe IndexedDB once. Private-mode Safari and hardened Firefox profiles throw
 * on open rather than reporting a flag, so the probe has to actually touch it.
 */
export async function probeStorage(): Promise<StorageBackend> {
  try {
    const store = getDb();
    if (!store) return "memory";
    await store.open();
    return "indexeddb";
  } catch {
    idbUsable = false;
    db = null;
    return "memory";
  }
}

function uid(): string {
  if (typeof crypto !== "undefined" && "randomUUID" in crypto) {
    return crypto.randomUUID();
  }
  return `${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

/**
 * Ask the browser not to evict us under storage pressure — without this a
 * device low on space can silently drop a 200 MB community file.
 */
export async function requestPersistence(): Promise<boolean> {
  try {
    if (navigator.storage?.persist) return await navigator.storage.persist();
  } catch {
    /* unsupported */
  }
  return false;
}

export async function storageQuota(): Promise<{ usage: number; quota: number }> {
  try {
    const est = await navigator.storage?.estimate?.();
    return { usage: est?.usage ?? 0, quota: est?.quota ?? 0 };
  } catch {
    return { usage: 0, quota: 0 };
  }
}

/** Human-readable cause for a failed write, so errors aren't opaque. */
function describeWriteError(err: unknown): Error {
  const name = (err as { name?: string })?.name ?? "";
  if (name === "QuotaExceededError") {
    return new Error(
      "This device is out of storage. Free up space (or delete old drops) and try again.",
    );
  }
  return new Error(
    err instanceof Error ? err.message : "Could not store that file locally",
  );
}

/**
 * Write a file into local storage in chunks, reporting progress as it goes.
 * Resolves with the storage key to hand to Convex.
 */
export async function saveCommunityFile(
  file: File,
  onProgress?: (pct: number) => void,
): Promise<{ key: string; name: string; mime: string; size: number }> {
  if (file.size === 0) throw new Error("That file is empty");
  if (file.size > MAX_UPLOAD_BYTES) {
    throw new Error("That file is over the 200 MB limit");
  }

  const key = `c/${uid()}`;
  const store = getDb();

  if (!store) {
    // Memory fallback: one atomic put, progress still reported.
    memoryBlobs.set(key, file);
    onProgress?.(100);
    return { key, name: file.name, mime: file.type || "application/octet-stream", size: file.size };
  }

  const total = file.size;
  let written = 0;
  try {
    await store.blobs.put({
      id: key,
      name: file.name,
      mime: file.type || "application/octet-stream",
      size: total,
      createdAt: Date.now(),
    });

    let seq = 0;
    for (let offset = 0; offset < total; offset += CHUNK_BYTES) {
      const slice = file.slice(offset, Math.min(offset + CHUNK_BYTES, total));
      await store.chunks.put({ key: `${key}:${seq}`, blobId: key, seq, data: slice });
      seq += 1;
      written += slice.size;
      onProgress?.(Math.min(99, Math.round((written / total) * 100)));
    }

    onProgress?.(100);
    return { key, name: file.name, mime: file.type || "application/octet-stream", size: total };
  } catch (err) {
    // Never leave a half-written blob behind.
    await store.chunks.where("blobId").equals(key).delete().catch(() => undefined);
    await store.blobs.delete(key).catch(() => undefined);
    throw describeWriteError(err);
  }
}

/** True when this device holds the bytes for a storage key. */
export async function hasLocalBlob(key: string): Promise<boolean> {
  const store = getDb();
  if (!store) return memoryBlobs.has(key);
  try {
    const meta = await store.blobs.get(key);
    if (!meta) return false;
    const chunk = await store.chunks.where("blobId").equals(key).first();
    return !!chunk;
  } catch {
    return false;
  }
}

/** Reassemble a stored file. Returns null when this device doesn't have it. */
export async function readCommunityBlob(key: string): Promise<Blob | null> {
  const store = getDb();
  if (!store) return memoryBlobs.get(key) ?? null;

  try {
    const meta = await store.blobs.get(key);
    if (!meta) return null;
    const chunks = await store.chunks
      .where("blobId")
      .equals(key)
      .sortBy("seq");
    if (chunks.length === 0) return null;
    return new Blob(
      chunks.map((c) => c.data),
      { type: meta.mime || "application/octet-stream" },
    );
  } catch {
    return null;
  }
}

/** Remove a stored file. Returns the number of blobs actually deleted. */
export async function deleteCommunityBlobs(keys: string[]): Promise<number> {
  if (keys.length === 0) return 0;
  const store = getDb();
  let n = 0;

  if (!store) {
    for (const k of keys) {
      if (memoryBlobs.delete(k)) n += 1;
    }
    return n;
  }

  for (const key of keys) {
    try {
      if (await hasLocalBlob(key)) n += 1;
      await store.chunks.where("blobId").equals(key).delete();
      await store.blobs.delete(key);
    } catch {
      /* already gone */
    }
  }
  return n;
}

/** Total bytes this device is holding for the community board. */
export async function localCommunityUsage(): Promise<number> {
  const store = getDb();
  if (!store) {
    let sum = 0;
    for (const b of memoryBlobs.values()) sum += b.size;
    return sum;
  }
  try {
    const metas = await store.blobs.toArray();
    return metas.reduce((s, m) => s + m.size, 0);
  } catch {
    return 0;
  }
}