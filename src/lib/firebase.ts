/**
 * Firebase Cloud Storage (5 GB free tier) powers the Community file board.
 * The SDK is imported lazily so the initial app bundle stays lean, and every
 * helper degrades gracefully when the project has no Firebase config yet.
 */

const cfg = {
  apiKey: import.meta.env.VITE_FIREBASE_API_KEY,
  authDomain: import.meta.env.VITE_FIREBASE_AUTH_DOMAIN,
  projectId: import.meta.env.VITE_FIREBASE_PROJECT_ID,
  storageBucket: import.meta.env.VITE_FIREBASE_STORAGE_BUCKET,
  messagingSenderId: import.meta.env.VITE_FIREBASE_MESSAGING_SENDER_ID,
  appId: import.meta.env.VITE_FIREBASE_APP_ID,
};

export const FIREBASE_KEYS = [
  "VITE_FIREBASE_API_KEY",
  "VITE_FIREBASE_AUTH_DOMAIN",
  "VITE_FIREBASE_PROJECT_ID",
  "VITE_FIREBASE_STORAGE_BUCKET",
  "VITE_FIREBASE_MESSAGING_SENDER_ID",
  "VITE_FIREBASE_APP_ID",
] as const;

export const firebaseConfigured = Boolean(
  cfg.apiKey && cfg.projectId && cfg.storageBucket,
);

type Storage = import("firebase/storage").FirebaseStorage;

let storePromise: Promise<Storage> | null = null;

async function getStore(): Promise<Storage> {
  if (!firebaseConfigured) {
    throw new Error(
      `Firebase is not configured yet — add ${FIREBASE_KEYS.join(", ")} in the Keys tab.`,
    );
  }
  if (!storePromise) {
    storePromise = (async () => {
      const { getApp, getApps, initializeApp } = await import("firebase/app");
      const { getStorage } = await import("firebase/storage");
      const app = getApps().length ? getApp() : initializeApp(cfg);
      return getStorage(app);
    })();
  }
  return await storePromise;
}

function sanitize(name: string): string {
  return name.replace(/[^a-zA-Z0-9._-]/g, "_").slice(-80) || "file";
}

export function communityPath(fileName: string): string {
  const id =
    typeof crypto !== "undefined" && "randomUUID" in crypto
      ? crypto.randomUUID()
      : `${Date.now()}-${Math.random().toString(36).slice(2)}`;
  return `community/${id}/${sanitize(fileName)}`;
}

/** Resumable upload with progress; resolves the final object path. */
export async function uploadCommunityFile(
  file: File,
  path: string,
  onProgress?: (pct: number) => void,
): Promise<string> {
  const storage = await getStore();
  const { ref, uploadBytesResumable } = await import("firebase/storage");
  const task = uploadBytesResumable(ref(storage, path), file, {
    contentType: file.type || "application/octet-stream",
  });
  await new Promise<void>((resolve, reject) => {
    task.on(
      "state_changed",
      (snap) => {
        const pct =
          snap.totalBytes > 0
            ? Math.round((snap.bytesTransferred / snap.totalBytes) * 100)
            : 0;
        onProgress?.(pct);
      },
      reject,
      () => resolve(),
    );
  });
  return path;
}

export async function downloadUrl(path: string): Promise<string> {
  const storage = await getStore();
  const { ref, getDownloadURL } = await import("firebase/storage");
  return await getDownloadURL(ref(storage, path));
}

/** Best-effort blob cleanup used by the 24h TTL sweep. */
export async function deleteCommunityPaths(paths: string[]): Promise<number> {
  if (paths.length === 0 || !firebaseConfigured) return 0;
  try {
    const storage = await getStore();
    const { ref, deleteObject } = await import("firebase/storage");
    let n = 0;
    for (const path of paths) {
      try {
        await deleteObject(ref(storage, path));
        n++;
      } catch {
        /* already gone or forbidden — ignore */
      }
    }
    return n;
  } catch {
    return 0;
  }
}