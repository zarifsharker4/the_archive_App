/**
 * Short-term memory for the AI panels (Henderson AI, Archive AI, Harrington AI).
 *
 * Why IndexedDB instead of component state:
 *
 *   - React state died on every navigation, so a panel "forgot" the thread the
 *     moment the user opened another Grid tile.
 *   - The old panels replayed the *entire* transcript into every prompt. Models
 *     treat a transcript as content to continue, so a long history of
 *     assistant replies produced replies that echoed the previous one — the
 *     "repetitive text echo" report. Storing a capped window and sending only a
 *     short, truncated context (see `buildContextWindow`) removes that loop at
 *     the source.
 *
 * One record per assistant (`threads` store, keyed by panel id), so a wiped
 * Henderson thread can never delete Archive AI's history.
 */

export interface StoredAiMessage {
  id: string;
  role: "user" | "assistant";
  text: string;
  at: number;
}

const DB_NAME = "archive-ai-memory";
const DB_VERSION = 1;
const STORE = "threads";

/** Hard cap on persisted messages, oldest dropped first. */
const MAX_STORED = 24;
/** A single stored reply is truncated so one huge answer cannot bloat the DB. */
const MAX_STORED_CHARS = 6000;

/** Turns sent as context. Two user/assistant exchanges is the useful window. */
const CONTEXT_TURNS = 6;
/** Per-message cap inside the context block. */
const CONTEXT_CHARS = 900;

interface ThreadRecord {
  id: string;
  messages: StoredAiMessage[];
  updatedAt: number;
}

let dbPromise: Promise<IDBDatabase> | null = null;

function openDb(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise<IDBDatabase>((resolve, reject) => {
    if (typeof indexedDB === "undefined") {
      reject(new Error("IndexedDB is unavailable in this shell"));
      return;
    }
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE)) {
        db.createObjectStore(STORE, { keyPath: "id" });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () =>
      reject(request.error ?? new Error("Could not open AI memory"));
    request.onblocked = () =>
      reject(new Error("AI memory is locked by another tab"));
  });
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

/** Persisted thread for one assistant, oldest first. Never throws. */
export async function loadThread(
  threadId: string,
): Promise<StoredAiMessage[]> {
  try {
    const db = await openDb();
    const tx = db.transaction(STORE, "readonly");
    const row = await requestResult(
      tx.objectStore(STORE).get(threadId) as IDBRequest<
        ThreadRecord | undefined
      >,
    );
    return Array.isArray(row?.messages) ? row.messages : [];
  } catch {
    return [];
  }
}

/** Persist a thread, pruning to the newest `MAX_STORED` messages. */
export async function saveThread(
  threadId: string,
  messages: readonly StoredAiMessage[],
): Promise<void> {
  try {
    const clean = messages
      .slice(-MAX_STORED)
      .map((message) => ({
        ...message,
        text: message.text.slice(0, MAX_STORED_CHARS),
      }));
    const db = await openDb();
    const tx = db.transaction(STORE, "readwrite");
    tx.objectStore(STORE).put({
      id: threadId,
      messages: clean,
      updatedAt: Date.now(),
    } satisfies ThreadRecord);
    await transactionDone(tx);
  } catch {
    /* memory is best-effort; the panel keeps working in-session */
  }
}

/** Wipe one thread — used by Henderson's Lab Mode privacy purge. */
export async function clearThread(threadId: string): Promise<void> {
  try {
    const db = await openDb();
    const tx = db.transaction(STORE, "readwrite");
    tx.objectStore(STORE).delete(threadId);
    await transactionDone(tx);
  } catch {
    /* nothing persisted, nothing to wipe */
  }
}

/**
 * The compact context handed to the model.
 *
 * Deliberately small and de-duplicated:
 *   - the panel's opening greeting is dropped (it is UI, not conversation);
 *   - adjacent duplicate texts collapse, which is what stopped the echo loop;
 *   - assistant turns are truncated hard, so a model cannot simply continue its
 *     own previous paragraph;
 *   - only the last `CONTEXT_TURNS` messages are included.
 */
export function buildContextWindow(
  messages: readonly StoredAiMessage[],
  options: { turns?: number; chars?: number } = {},
): StoredAiMessage[] {
  const turns = options.turns ?? CONTEXT_TURNS;
  const chars = options.chars ?? CONTEXT_CHARS;
  const body = messages.slice(1);

  const deduped: StoredAiMessage[] = [];
  for (const message of body) {
    const previous = deduped[deduped.length - 1];
    if (
      previous &&
      previous.role === message.role &&
      previous.text.trim() === message.text.trim()
    ) {
      continue;
    }
    deduped.push(message);
  }

  return deduped.slice(-turns).map((message) => ({
    ...message,
    text:
      message.text.length > chars
        ? `${message.text.slice(0, chars).trimEnd()}…`
        : message.text,
  }));
}

/**
 * Render the context window as a prompt prefix.
 *
 * The instruction line matters as much as the transcript: it tells the model
 * the block is reference material, not text to continue, which is the second
 * half of the repetition fix.
 */
export function formatContextWindow(messages: readonly StoredAiMessage[]): string {
  const window = buildContextWindow(messages);
  if (window.length === 0) return "";
  const lines = window.map(
    (message) =>
      `${message.role === "user" ? "User" : "Assistant"}: ${message.text}`,
  );
  return [
    "Earlier turns in this conversation (reference only — do not repeat or continue them):",
    ...lines,
    "",
    "Now answer the new user message below on its own merits.",
  ].join("\n");
}
