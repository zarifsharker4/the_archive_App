// Runtime verification of the Dexie chunked-store logic in
// src/lib/community-storage.ts, executed against a real IndexedDB
// implementation (fake-indexeddb). This exercises the exact schema, the
// compound [blobId+seq] key, chunk write order, reassembly, and delete.
//
// Run: bun run verify:community-storage
// NOTE: a fake IndexedDB must be installed on globalThis *before* Dexie is
// imported — Dexie snapshots the environment at module-evaluation time. This
// file must therefore be run as:
//   node --import ./scripts/fake-idb-preload.ts scripts/verify-community-storage.ts
//
// Under Node, not Bun: Bun's Blob.slice() on large files reports the sliced
// size but keeps the *entire* file's bytes, so a 25 MB round-trip reads back
// as 52 MB and fails checks that are correct in a browser. Node's Blob
// semantics match the browsers this code actually runs in.
import Dexie, { type EntityTable } from "dexie";

const CHUNK_BYTES = 8 * 1024 * 1024;

interface BlobMeta {
  id: string;
  name: string;
  mime: string;
  size: number;
  createdAt: number;
}
interface BlobChunk {
  key: string;
  blobId: string;
  seq: number;
  data: Blob;
}

// Same schema as src/lib/community-storage.ts
class CommunityStore extends Dexie {
  blobs!: EntityTable<BlobMeta, "id">;
  chunks!: EntityTable<BlobChunk, "key">;
  constructor() {
    super("verify-community");
    this.version(1).stores({
      blobs: "id, createdAt",
      chunks: "[blobId+seq], blobId",
    });
  }
}

let failures = 0;
function check(label: string, cond: boolean, detail = "") {
  console.log(`${cond ? "PASS" : "FAIL"}  ${label}${detail ? ` — ${detail}` : ""}`);
  if (!cond) failures += 1;
}

/** Mirrors saveCommunityFile's chunked write. */
async function save(store: CommunityStore, file: File) {
  const key = `c/${crypto.randomUUID()}`;
  await store.blobs.put({
    id: key,
    name: file.name,
    mime: file.type || "application/octet-stream",
    size: file.size,
    createdAt: Date.now(),
  });
  const progress: number[] = [];
  let seq = 0;
  let written = 0;
  for (let offset = 0; offset < file.size; offset += CHUNK_BYTES) {
    const slice = file.slice(offset, Math.min(offset + CHUNK_BYTES, file.size));
    await store.chunks.put({ key: `${key}:${seq}`, blobId: key, seq, data: slice });
    seq += 1;
    written += slice.size;
    progress.push(Math.min(99, Math.round((written / file.size) * 100)));
  }
  progress.push(100);
  return { key, chunkCount: seq, progress };
}

/** Mirrors readCommunityBlob's reassembly. */
async function read(store: CommunityStore, key: string) {
  const meta = await store.blobs.get(key);
  if (!meta) return null;
  const chunks = await store.chunks.where("blobId").equals(key).sortBy("seq");
  if (chunks.length === 0) return null;
  return new Blob(
    chunks.map((c) => c.data),
    { type: meta.mime },
  );
}

async function hasLocal(store: CommunityStore, key: string) {
  const meta = await store.blobs.get(key);
  if (!meta) return false;
  const chunk = await store.chunks.where("blobId").equals(key).first();
  return !!chunk;
}

const store = new CommunityStore();
await store.open();

// ── Small file (inline-eligible) ────────────────────────────────────────────
const small = new File([new Uint8Array(1234).fill(65)], "app.apk", {
  type: "application/vnd.android.package-archive",
});
const s = await save(store, small);
check("small: written to blob table", await hasLocal(store, s.key));
const sBlob = await read(store, s.key);
check("small: reassembles to exact size", sBlob?.size === 1234, `got ${sBlob?.size}`);
const sBytes = new Uint8Array(await sBlob!.arrayBuffer());
check("small: byte content preserved", sBytes.every((b) => b === 65));

// ── Multi-chunk file ───────────────────────────────────────────────────────
// 25 MB => 4 chunks (8+8+8+1), exercises ordering across the compound key.
const big = new File([new Uint8Array(25 * 1024 * 1024).fill(7)], "big.apk", {
  type: "application/octet-stream",
});
const b = await save(store, big);
check("25MB: split into 4 chunks", b.chunkCount === 4, `got ${b.chunkCount}`);
const bBlob = await read(store, b.key);
check("25MB: reassembles to exact size", bBlob?.size === big.size, `got ${bBlob?.size}`);
const bBytes = new Uint8Array(await bBlob!.arrayBuffer());
check(
  "25MB: every byte identical after round-trip",
  bBytes.length === big.size && bBytes.every((v) => v === 7),
);

// ── Two blobs must not bleed into each other ───────────────────────────────
const other = new File([new Uint8Array(100).fill(9)], "other.bin");
const o = await save(store, other);
check("isolation: other blob independent", (await read(store, o.key))?.size === 100);
check("isolation: first blob unaffected", (await read(store, s.key))?.size === 1234);

// ── Missing blob returns null (drives the "not on this device" path) ───────
check("missing key returns null", (await read(store, "c/does-not-exist")) === null);
check("missing key hasLocal=false", (await hasLocal(store, "c/nope")) === false);

// ── Delete frees bytes ─────────────────────────────────────────────────────
await store.chunks.where("blobId").equals(b.key).delete();
await store.blobs.delete(b.key);
const after = await store.chunks.where("blobId").equals(b.key).count();
check("delete: chunks removed", after === 0, `${after} left`);
check("delete: blob meta removed", (await store.blobs.get(b.key)) === undefined);
check("delete: siblings untouched", (await hasLocal(store, o.key)) === true);

// ── Progress is monotonic ──────────────────────────────────────────────────
let mono = true;
for (let i = 1; i < b.progress.length; i += 1) {
  if (b.progress[i] < b.progress[i - 1]) mono = false;
}
check("progress monotonic", mono, b.progress.join(","));

await store.delete();
console.log(failures === 0 ? "\nALL CHECKS PASSED" : `\n${failures} CHECK(S) FAILED`);
process.exit(failures === 0 ? 0 : 1);