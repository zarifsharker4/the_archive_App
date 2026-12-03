// Preload: installs a fake IndexedDB environment on globalThis *before* Dexie
// is imported, because Dexie snapshots the environment at module-evaluation
// time. Used via `bun --preload ./scripts/fake-idb-preload.ts` and
// `node --import ./scripts/fake-idb-preload.ts`.
import { IDBKeyRange, indexedDB } from "fake-indexeddb";

const g = globalThis as unknown as Record<string, unknown>;
g.indexedDB = indexedDB;
g.IDBKeyRange = IDBKeyRange;

export {};