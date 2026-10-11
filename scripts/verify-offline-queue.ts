/**
 * Behavioural check for the offline mutation queue (Module 4).
 *
 * Exercises the real exported API against a LocalStorage + window shim:
 *  1. enqueue persists to `pendingOps` (survives "reload" via a fresh read)
 *  2. a flush replays ops in order and drains the journal
 *  3. a failing handler keeps the op with attempts++ and an error recorded
 *  4. backoff grows exponentially and is capped at 60s
 *
 * Run: bun scripts/verify-offline-queue.ts
 */

// ── Minimal browser shim ────────────────────────────────────────────────────
const store = new Map<string, string>();
(globalThis as Record<string, unknown>).localStorage = {
  getItem: (k: string) => (store.has(k) ? store.get(k)! : null),
  setItem: (k: string, v: string) => void store.set(k, v),
  removeItem: (k: string) => void store.delete(k),
};
const listeners = new Set<() => void>();
(globalThis as Record<string, unknown>).window = {
  addEventListener: () => {},
  removeEventListener: () => {},
};
(globalThis as Record<string, unknown>).document = {
  visibilityState: "visible",
  addEventListener: () => {},
  removeEventListener: () => {},
};
(globalThis as Record<string, unknown>).navigator = { onLine: false };
let uuid = 0;
(globalThis as Record<string, unknown>).crypto = {
  randomUUID: () => `op-${++uuid}`,
};

const q = await import("../src/lib/offline-queue");

let pass = 0;
let fail = 0;
function check(name: string, cond: boolean) {
  if (cond) {
    pass += 1;
    console.log(`  ok   ${name}`);
  } else {
    fail += 1;
    console.error(`  FAIL ${name}`);
  }
}

// ── 1. enqueue persists ─────────────────────────────────────────────────────
q.enqueue("posts.deleteDrop", { postId: "p1" });
q.enqueue("posts.updateDrop", { postId: "p2", tags: ["a"] });
check("two ops queued", q.pendingCount() === 2);
const raw = JSON.parse(store.get(q.QUEUE_KEY) ?? "[]");
check("journal written to pendingOps key", raw.length === 2);
check("kind round-trips", raw[1].kind === "posts.updateDrop");

// ── 2. dedupe ───────────────────────────────────────────────────────────────
q.enqueue("posts.deleteDrop", { postId: "p3" }, "p3");
q.enqueue("posts.deleteDrop", { postId: "p3" }, "p3");
check("dedupe key collapses repeats", q.pendingCount() === 3);

// ── 3. flush drains in order ────────────────────────────────────────────────
(globalThis as Record<string, unknown>).navigator = { onLine: true };
const seen: string[] = [];
q.registerHandler("posts.deleteDrop", async (args) => {
  seen.push(`del:${(args as { postId: string }).postId}`);
});
q.registerHandler("posts.updateDrop", async (args) => {
  seen.push(`upd:${(args as { postId: string }).postId}`);
});
const first = await q.flush();
check("flush drained the queue", q.pendingCount() === 0);
check("three ops replayed", first.flushed === 3);
check("replay preserved order", seen.join(",") === "del:p1,upd:p2,del:p3");

// ── 4. failure keeps the op with backoff metadata ───────────────────────────
q.enqueue("posts.restoreDrop", { postId: "p9" });
q.registerHandler("posts.restoreDrop", async () => {
  throw new Error("network down");
});
const second = await q.flush();
check("failing op stays queued", q.pendingCount() === 1);
check("failure counted", second.failed === 1);
const [kept] = JSON.parse(store.get(q.QUEUE_KEY) ?? "[]");
check("attempts incremented", kept.attempts === 1);
check("error recorded", kept.lastError === "network down");

// ── 5. exponential backoff, capped ──────────────────────────────────────────
const fixed = () => 0.5;
const d1 = q.backoffDelay(1, fixed);
const d2 = q.backoffDelay(2, fixed);
const d3 = q.backoffDelay(3, fixed);
const d20 = q.backoffDelay(20, fixed);
check("backoff grows", d1 < d2 && d2 < d3);
check("backoff base is 1s", d1 === 1000);
check("backoff is capped at 60s", d20 === 60_000);

console.log(`\n${pass} pass / ${fail} fail`);
process.exit(fail === 0 ? 0 : 1);
