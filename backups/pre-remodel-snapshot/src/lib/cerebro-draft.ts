/**
 * Cerebro Studio — crash-safe draft storage.
 *
 * An edit lives entirely in React state, so a reload, a tab close or a renderer
 * crash used to lose the timeline with no warning. Every ten seconds the studio
 * writes one compact snapshot here; on the next entry the studio offers to
 * restore it instead of silently starting over.
 *
 * IndexedDB is the primary store (large timelines, no 5 MB localStorage quota).
 * A browser without IndexedDB — or a private window that refuses the open —
 * falls back to localStorage so the recovery still works.
 *
 * Media added from the device arrives as a `blob:` object URL. Those URLs are
 * valid only for the page that created them, so they are stripped before the
 * draft is written (the timeline, effects, titles and keys are what matter) and
 * the studio tells the user to re-add the file. `data:` URLs are kept unless the
 * snapshot would exceed the size budget.
 */

const DB_NAME = "archive-cerebro-drafts";
const DB_VERSION = 1;
const STORE = "drafts";
const RECORD_ID = "active";
const FALLBACK_KEY = "archive.cerebro.draft.v1";

/** Keep one snapshot under this size; a draft is not an export. */
const MAX_DRAFT_CHARS = 3_000_000;

export interface CerebroDraft {
  version: 1;
  title: string;
  aspect: string;
  clips: unknown[];
  savedAt: number;
  /** Media clips whose device-local `blob:` source could not be persisted. */
  droppedMedia: number;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * Snapshot the timeline. Pure and synchronous so the caller can build it on an
 * unload handler where awaiting is not guaranteed to finish.
 */
export function buildCerebroDraft(
  clips: readonly unknown[],
  title: string,
  aspect: string,
  savedAt = Date.now(),
): CerebroDraft {
  let droppedMedia = 0;
  const strip = (dropData: boolean): unknown[] =>
    clips.map((clip) => {
      if (!isRecord(clip)) return clip;
      const src = clip.src;
      if (typeof src !== "string") return clip;
      if (src.startsWith("blob:") || (dropData && src.startsWith("data:"))) {
        droppedMedia += 1;
        const { src: _drop, ...rest } = clip;
        return rest;
      }
      return clip;
    });

  let serialized = strip(false);
  let draft: CerebroDraft = {
    version: 1,
    title,
    aspect,
    clips: serialized,
    savedAt,
    droppedMedia,
  };

  // A few pasted data URLs can blow past the budget; in that case the visuals
  // are re-added next session but the timeline itself still survives.
  if (JSON.stringify(draft).length > MAX_DRAFT_CHARS) {
    droppedMedia = 0;
    serialized = strip(true);
    draft = { ...draft, clips: serialized, droppedMedia };
  }
  return draft;
}

let dbPromise: Promise<IDBDatabase | null> | null = null;

function openDb(): Promise<IDBDatabase | null> {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise<IDBDatabase | null>((resolve) => {
    if (typeof indexedDB === "undefined") {
      resolve(null);
      return;
    }
    try {
      const request = indexedDB.open(DB_NAME, DB_VERSION);
      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains(STORE)) {
          db.createObjectStore(STORE, { keyPath: "id" });
        }
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => resolve(null);
      request.onblocked = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
  // A failed open must not poison every later attempt.
  void dbPromise.then((db) => {
    if (!db) dbPromise = null;
  });
  return dbPromise;
}

function readFallback(): CerebroDraft | null {
  try {
    const raw = localStorage.getItem(FALLBACK_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as CerebroDraft;
    return parsed && parsed.version === 1 && Array.isArray(parsed.clips)
      ? parsed
      : null;
  } catch {
    return null;
  }
}

function writeFallback(draft: CerebroDraft | null): void {
  try {
    if (draft) localStorage.setItem(FALLBACK_KEY, JSON.stringify(draft));
    else localStorage.removeItem(FALLBACK_KEY);
  } catch {
    /* quota or a blocked storage partition — recovery is best-effort */
  }
}

/** Write the current snapshot. Never throws: a draft miss must not break a save. */
export async function saveCerebroDraft(draft: CerebroDraft): Promise<void> {
  const db = await openDb();
  if (!db) {
    writeFallback(draft);
    return;
  }
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE, "readwrite");
      tx.objectStore(STORE).put({ id: RECORD_ID, ...draft });
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error("draft write failed"));
      tx.onabort = () => reject(tx.error ?? new Error("draft write aborted"));
    });
    // Mirror into localStorage as a second chance for a browser that evicts
    // IndexedDB under storage pressure.
    writeFallback(draft);
  } catch {
    writeFallback(draft);
  }
}

/** The newest recoverable draft, or null when there is nothing to restore. */
export async function loadCerebroDraft(): Promise<CerebroDraft | null> {
  const db = await openDb();
  if (db) {
    try {
      const row = await new Promise<Record<string, unknown> | undefined>(
        (resolve, reject) => {
          const tx = db.transaction(STORE, "readonly");
          const request = tx.objectStore(STORE).get(RECORD_ID);
          request.onsuccess = () =>
            resolve(request.result as Record<string, unknown> | undefined);
          request.onerror = () =>
            reject(request.error ?? new Error("draft read failed"));
        },
      );
      if (row && Array.isArray(row.clips) && row.clips.length > 0) {
        return {
          version: 1,
          title: typeof row.title === "string" ? row.title : "Untitled Archive edit",
          aspect: typeof row.aspect === "string" ? row.aspect : "16:9",
          clips: row.clips,
          savedAt: typeof row.savedAt === "number" ? row.savedAt : Date.now(),
          droppedMedia: typeof row.droppedMedia === "number" ? row.droppedMedia : 0,
        };
      }
    } catch {
      /* fall through to the localStorage mirror */
    }
  }
  return readFallback();
}

/** Drop the draft — after a restore or when the user discards it. */
export async function clearCerebroDraft(): Promise<void> {
  writeFallback(null);
  const db = await openDb();
  if (!db) return;
  try {
    await new Promise<void>((resolve) => {
      const tx = db.transaction(STORE, "readwrite");
      tx.objectStore(STORE).delete(RECORD_ID);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
      tx.onabort = () => resolve();
    });
  } catch {
    /* nothing else to clear */
  }
}
