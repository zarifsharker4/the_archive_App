/**
 * Local cache purge (Specification Section 1).
 *
 * A wipe is only half-done server-side. The bytes this device holds — the
 * IndexedDB vaults and every `archive.*` key in localStorage — belong to the
 * browser profile, and no server can reach them. So the moment a client
 * discovers its account is gone (or the user self-deletes), it wipes its own
 * copy and falls back to the welcome screen with nothing retained.
 *
 * What this deliberately does NOT touch: appearance and audio preferences
 * (`archive.theme`, `archive.type`, `archive.audio.*`). Those describe the
 * device, not the person, and the spec asks for a clean *account*, not a factory
 * reset. Pass `{ keepPreferences: false }` to force a full device reset too.
 */

/** Every Dexie database this app can open. */
export const ARCHIVE_DB_NAMES = [
  "archive-vault",
  "archive-upside-down",
  "archive-community",
] as const;

/** Device-level preferences that survive an account wipe unless told otherwise. */
const KEEP_ON_WIPE = ["archive.theme", "archive.type"];

/** `archive.*` keys that hold account data rather than device preferences. */
const ACCOUNT_KEY_PREFIXES = ["archive."];

function deleteDatabase(name: string): Promise<boolean> {
  return new Promise((resolve) => {
    if (typeof indexedDB === "undefined") {
      resolve(false);
      return;
    }
    let settled = false;
    const done = (ok: boolean) => {
      if (settled) return;
      settled = true;
      resolve(ok);
    };
    try {
      const req = indexedDB.deleteDatabase(name);
      // `blocked` fires when another tab still holds the DB open. We resolve
      // false rather than hanging: a stale tab holding a vault open is not a
      // reason to leave the caller awaiting forever.
      req.onsuccess = () => done(true);
      req.onerror = () => done(false);
      req.onblocked = () => done(false);
    } catch {
      done(false);
    }
  });
}

export interface PurgeResult {
  databasesDeleted: string[];
  storageKeysRemoved: string[];
}

/**
 * Destroy every local trace of the account. Safe to call when there is nothing
 * to delete (idempotent) and safe to call in private mode.
 */
export async function purgeLocalArchive(
  opts: { keepPreferences?: boolean } = {},
): Promise<PurgeResult> {
  const keepPreferences = opts.keepPreferences ?? true;

  const databasesDeleted: string[] = [];
  for (const name of ARCHIVE_DB_NAMES) {
    if (await deleteDatabase(name)) databasesDeleted.push(name);
  }

  const storageKeysRemoved: string[] = [];

  const sweep = (store: Storage) => {
    try {
      const keys: string[] = [];
      for (let i = 0; i < store.length; i++) {
        const k = store.key(i);
        if (k) keys.push(k);
      }
      for (const key of keys) {
        const isPreference =
          KEEP_ON_WIPE.includes(key) ||
          key.startsWith("archive.audio.") ||
          key.startsWith("archive.fx.");
        if (keepPreferences && isPreference) continue;
        // Convex Auth's own tokens are removed too: after a wipe the refresh
        // token must not survive to resurrect a dead session.
        if (
          ACCOUNT_KEY_PREFIXES.some((p) => key.startsWith(p)) ||
          key.startsWith("__convexAuth")
        ) {
          store.removeItem(key);
          storageKeysRemoved.push(key);
        }
      }
    } catch {
      /* private mode */
    }
  };

  try {
    sweep(window.localStorage);
  } catch {
    /* private mode */
  }
  try {
    sweep(window.sessionStorage);
  } catch {
    /* private mode */
  }

  return { databasesDeleted, storageKeysRemoved };
}

/**
 * Best-effort cache clear for the service worker. A wiped account must not be
 * able to read a stale shell straight out of the cache after signing out.
 */
export async function purgeServiceWorkerCaches(): Promise<void> {
  try {
    if (!("caches" in window)) return;
    const keys = await caches.keys();
    await Promise.all(keys.map((k) => caches.delete(k)));
  } catch {
    /* best effort */
  }
}

/** Full teardown: local data + SW caches. Used on wipe and on self-delete. */
export async function purgeEverything(): Promise<PurgeResult> {
  const result = await purgeLocalArchive();
  await purgeServiceWorkerCaches();
  return result;
}