/**
 * Persistent offline mutation queue ("Module 4").
 *
 * Mobile connections drop constantly — a tunnel, a lift, a dead zone — and a
 * request that fails mid-flight silently loses the user's action. This module
 * keeps a durable LocalStorage journal of pending mutations so nothing is lost:
 *
 *   • `enqueue(kind, args)` records an intent. It survives a reload, a crash
 *     and a full app kill, because it is written to `localStorage` synchronously
 *     before the network is ever touched.
 *   • Handlers are registered by the app layer (see `useOfflineQueue`) mapping
 *     each `kind` back to the matching Convex mutation.
 *   • `flush()` replays the journal in order. A failed operation stays queued
 *     with an incremented `attempts` count and a recorded error, and the flusher
 *     retries it on the next `online` event or timer tick with **exponential
 *     backoff** (1s → 2s → 4s … capped at 60s).
 *
 * The store is observable through `subscribe`, so React can render the live
 * pending count with `useSyncExternalStore` and never miss an update.
 */

export interface PendingOp {
  /** Stable id, also used to dedupe re-enqueues of the same action. */
  id: string;
  /** Handler key, e.g. `posts.deleteDrop`. */
  kind: string;
  /** Serializable mutation arguments. */
  args: Record<string, unknown>;
  createdAt: number;
  attempts: number;
  lastError?: string;
}

export type OpHandler = (args: Record<string, unknown>) => Promise<unknown>;

export const QUEUE_KEY = "pendingOps";
const BACKOFF_BASE_MS = 1_000;
const BACKOFF_MAX_MS = 60_000;

// ── Store ───────────────────────────────────────────────────────────────────

const handlers = new Map<string, OpHandler>();
const listeners = new Set<() => void>();
// `useSyncExternalStore` needs a stable snapshot reference; we only rebuild it
// when the queue actually changes, so React bails out of identical renders.
let snapshot: PendingOp[] = [];

function read(): PendingOp[] {
  try {
    const raw = localStorage.getItem(QUEUE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (op): op is PendingOp =>
        !!op &&
        typeof op === "object" &&
        typeof (op as PendingOp).id === "string" &&
        typeof (op as PendingOp).kind === "string",
    );
  } catch {
    return [];
  }
}


function commit(ops: PendingOp[]): void {
  snapshot = ops;
  try {
    if (ops.length === 0) localStorage.removeItem(QUEUE_KEY);
    else localStorage.setItem(QUEUE_KEY, JSON.stringify(ops));
  } catch {
    /* private mode / quota — the in-memory copy still flushes this session */
  }
  for (const l of listeners) l();
}

/** Subscribe to queue changes (for `useSyncExternalStore`). */
export function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Current queue snapshot; stable identity until the queue changes. */
export function getSnapshot(): PendingOp[] {
  return snapshot;
}

/** Re-read from disk and notify — called once on boot and on `storage` events. */
export function refresh(): void {
  commit(read());
}

export function pendingOps(): PendingOp[] {
  return snapshot;
}

export function pendingCount(): number {
  return snapshot.length;
}

// ── Enqueue / dequeue ───────────────────────────────────────────────────────

/**
 * Record an intent that must eventually reach the backend.
 *
 * `dedupeKey` collapses the common "user taps twice while offline" case into a
 * single replayed operation.
 */
export function enqueue(
  kind: string,
  args: Record<string, unknown>,
  dedupeKey?: string,
): PendingOp {
  const ops = read();
  if (dedupeKey) {
    const existing = ops.find(
      (op) => op.kind === kind && op.id.endsWith(`:${dedupeKey}`),
    );
    if (existing) return existing;
  }
  const op: PendingOp = {
    id: `${crypto.randomUUID()}${dedupeKey ? `:${dedupeKey}` : ""}`,
    kind,
    args,
    createdAt: Date.now(),
    attempts: 0,
  };
  commit([...ops, op]);
  return op;
}

/** Remove a specific op (after a successful replay). */
export function dequeue(id: string): void {
  commit(read().filter((op) => op.id !== id));
}

export function clearQueue(): void {
  commit([]);
}

// Populate the in-memory snapshot from disk as soon as the module loads, so a
// badge rendered on the very first frame already shows a queue left by a
// previous session.
if (typeof window !== "undefined") refresh();

// ── Handlers ────────────────────────────────────────────────────────────────

/**
 * Bind a handler to an op `kind`. Returns an unbind function. The last
 * registration for a kind wins, so a hot-reload or a remount cannot leave two
 * handlers racing to replay the same op.
 */
export function registerHandler(kind: string, handler: OpHandler): () => void {
  handlers.set(kind, handler);
  return () => {
    if (handlers.get(kind) === handler) handlers.delete(kind);
  };
}

export function hasHandler(kind: string): boolean {
  return handlers.has(kind);
}

// ── Backoff + flush ─────────────────────────────────────────────────────────

/** Exponential backoff with a 60s ceiling and a small jitter. */
export function backoffDelay(attempts: number, rand: () => number = Math.random): number {
  const base = Math.min(BACKOFF_BASE_MS * 2 ** Math.max(0, attempts - 1), BACKOFF_MAX_MS);
  return Math.round(base * (0.8 + rand() * 0.4));
}

export function isOnline(): boolean {
  if (typeof navigator === "undefined" || typeof navigator.onLine !== "boolean") return true;
  return navigator.onLine;
}

export interface FlushResult {
  flushed: number;
  failed: number;
  remaining: number;
}

let flushing: Promise<FlushResult> | null = null;

/**
 * Replay the journal in order. In-flight calls are coalesced: a second flush
 * while one is running returns the same promise instead of double-sending.
 */
export function flush(): Promise<FlushResult> {
  if (flushing) return flushing;
  flushing = (async () => {
    if (!isOnline()) {
      return { flushed: 0, failed: 0, remaining: read().length };
    }
    let ops = read();
    let flushed = 0;
    let failed = 0;

    for (const op of ops) {
      const handler = handlers.get(op.kind);
      if (!handler) {
        // Unknown op (handler not mounted yet): leave it queued untouched so a
        // later boot with the handler present can still deliver it.
        continue;
      }
      try {
        await handler(op.args);
        dequeue(op.id);
        flushed += 1;
      } catch (err) {
        failed += 1;
        // Re-read so a concurrent enqueue is not clobbered, then record the
        // failure against this op only.
        ops = read().map((row) =>
          row.id === op.id
            ? {
                ...row,
                attempts: row.attempts + 1,
                lastError: err instanceof Error ? err.message : String(err),
              }
            : row,
        );
        commit(ops);
        // A network blip usually fails everything after it — stop this pass and
        // let the backoff schedule try again once the link recovers.
        break;
      }
    }
    return { flushed, failed, remaining: read().length };
  })().finally(() => {
    flushing = null;
  });
  return flushing;
}

// ── Auto-reconnect / backoff loop ───────────────────────────────────────────

export interface AutoFlushOptions {
  /** Called after each pass with the queue state, for toasts/badges. */
  onSettled?: (result: FlushResult) => void;
}

/**
 * Start watching for reconnection and replaying the queue.
 *
 * Triggers a flush on: boot, `online`, tab focus/visibility, and a timer whose
 * delay grows with the number of recorded attempts (exponential backoff). All
 * listeners are torn down by the returned function.
 */
export function startAutoFlush(opts: AutoFlushOptions = {}): () => void {
  let timer: ReturnType<typeof setTimeout> | null = null;
  let stopped = false;

  const schedule = (delay: number) => {
    if (stopped) return;
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => void pass(), delay);
  };

  const pass = async () => {
    if (stopped) return;
    const result = await flush();
    opts.onSettled?.(result);
    const remaining = read();
    if (remaining.length > 0) {
      const attempts = Math.max(...remaining.map((op) => op.attempts));
      schedule(backoffDelay(attempts));
    } else {
      schedule(30_000); // idle heartbeat
    }
  };

  const onOnline = () => void pass();
  const onVisible = () => {
    if (document.visibilityState === "visible") void pass();
  };

  window.addEventListener("online", onOnline);
  window.addEventListener("offline", () => schedule(backoffDelay(1)));
  document.addEventListener("visibilitychange", onVisible);
  // Ensure we always have a retry loop running even with no queue events.
  schedule(pendingCount() > 0 ? 0 : 30_000);

  return () => {
    stopped = true;
    if (timer) clearTimeout(timer);
    window.removeEventListener("online", onOnline);
    document.removeEventListener("visibilitychange", onVisible);
  };
}
