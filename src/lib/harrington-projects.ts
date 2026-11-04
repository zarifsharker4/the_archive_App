/**
 * Harrington AI — local project registry.
 *
 * Everything a generated project needs lives in this browser, in IndexedDB and
 * localStorage, rather than on the deployment:
 *
 *   projects — one row per project (name, timestamps, summary, GitHub target);
 *   files    — the generated source files, keyed `${projectId}:${path}`;
 *   messages — the project's chat/thread, so reopening it restores context;
 *   settings — small preferences (last active project, GitHub repo/branch).
 *
 * The result is that Harrington can create, store, re-open, execute (live
 * preview) and push a codebase with no server round-trip, on any device, and
 * that the work survives a reload even with the network off.
 *
 * The GitHub token is deliberately NOT stored here. It lives in a separate
 * `localStorage` key owned by `harrington-github.ts`, so wiping projects can
 * never leak or orphan a credential record.
 */

const DB_NAME = "archive-harrington";
const DB_VERSION = 1;
const PROJECTS = "projects";
const FILES = "files";
const MESSAGES = "messages";

const ACTIVE_PROJECT_KEY = "archive.harrington.active-project";

export interface HarringtonProject {
  id: string;
  name: string;
  createdAt: number;
  updatedAt: number;
  /** One-line description the model produced with the codebase. */
  summary?: string;
  /** `owner/repo` this project was last pushed to. */
  repo?: string;
  /** Branch last pushed to (defaults to `main`). */
  branch?: string;
  /** Set when the model produced a runnable HTML preview. */
  previewable?: boolean;
}

export interface HarringtonFile {
  projectId: string;
  path: string;
  content: string;
  updatedAt: number;
}

export interface HarringtonMessage {
  id: string;
  role: "user" | "assistant";
  text: string;
  at: number;
  /** Files the model attached to this reply, for the inline file summary. */
  files?: string[];
}

interface FileRecord extends HarringtonFile {
  key: string;
}

interface MessageRecord {
  projectId: string;
  messages: HarringtonMessage[];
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
      if (!db.objectStoreNames.contains(PROJECTS)) {
        db.createObjectStore(PROJECTS, { keyPath: "id" });
      }
      if (!db.objectStoreNames.contains(FILES)) {
        const store = db.createObjectStore(FILES, { keyPath: "key" });
        store.createIndex("by_project", "projectId");
      }
      if (!db.objectStoreNames.contains(MESSAGES)) {
        db.createObjectStore(MESSAGES, { keyPath: "projectId" });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () =>
      reject(request.error ?? new Error("Could not open Harrington storage"));
    request.onblocked = () =>
      reject(new Error("Harrington storage is locked by another tab"));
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

function slugify(name: string): string {
  const slug = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40);
  return slug || "project";
}

/** Newest first. Never throws — an unavailable DB reads as an empty list. */
export async function listProjects(): Promise<HarringtonProject[]> {
  try {
    const db = await openDb();
    const tx = db.transaction(PROJECTS, "readonly");
    const rows = await requestResult(
      tx.objectStore(PROJECTS).getAll() as IDBRequest<HarringtonProject[]>,
    );
    return rows.sort((a, b) => b.updatedAt - a.updatedAt);
  } catch {
    return [];
  }
}

export async function getProject(
  id: string,
): Promise<HarringtonProject | null> {
  try {
    const db = await openDb();
    const tx = db.transaction(PROJECTS, "readonly");
    const row = await requestResult(
      tx.objectStore(PROJECTS).get(id) as IDBRequest<
        HarringtonProject | undefined
      >,
    );
    return row ?? null;
  } catch {
    return null;
  }
}

export async function createProject(
  name: string,
  summary?: string,
): Promise<HarringtonProject> {
  const now = Date.now();
  const base = slugify(name);
  const project: HarringtonProject = {
    id: `${base}-${now.toString(36)}`,
    name: name.trim() || "Untitled project",
    createdAt: now,
    updatedAt: now,
    summary,
  };
  const db = await openDb();
  const tx = db.transaction(PROJECTS, "readwrite");
  tx.objectStore(PROJECTS).put(project);
  await transactionDone(tx);
  setActiveProjectId(project.id);
  return project;
}

export async function updateProject(
  id: string,
  patch: Partial<Omit<HarringtonProject, "id" | "createdAt">>,
): Promise<HarringtonProject | null> {
  const existing = await getProject(id);
  if (!existing) return null;
  const next: HarringtonProject = {
    ...existing,
    ...patch,
    updatedAt: Date.now(),
  };
  const db = await openDb();
  const tx = db.transaction(PROJECTS, "readwrite");
  tx.objectStore(PROJECTS).put(next);
  await transactionDone(tx);
  return next;
}

export async function deleteProject(id: string): Promise<void> {
  const db = await openDb();
  const files = await listFiles(id);
  const tx = db.transaction([PROJECTS, FILES, MESSAGES], "readwrite");
  tx.objectStore(PROJECTS).delete(id);
  for (const file of files) {
    tx.objectStore(FILES).delete(`${id}:${file.path}`);
  }
  tx.objectStore(MESSAGES).delete(id);
  await transactionDone(tx);
  if (getActiveProjectId() === id) setActiveProjectId(null);
}

/** All files for one project, sorted so `index.html` is listed first. */
export async function listFiles(projectId: string): Promise<HarringtonFile[]> {
  try {
    const db = await openDb();
    const tx = db.transaction(FILES, "readonly");
    const index = tx.objectStore(FILES).index("by_project");
    const rows = await requestResult(
      index.getAll(projectId) as IDBRequest<FileRecord[]>,
    );
    return rows
      .map((row) => {
        const { key: _key, ...file } = row;
        void _key;
        return file;
      })
      .sort((a, b) => {
        if (a.path === "index.html") return -1;
        if (b.path === "index.html") return 1;
        return a.path.localeCompare(b.path);
      });
  } catch {
    return [];
  }
}

/**
 * Replace a project's file set.
 *
 * `replace` is the default because a generation describes the *whole* project;
 * leaving stale files behind is what produced previews that mixed an old
 * stylesheet with new markup.
 */
export async function saveFiles(
  projectId: string,
  files: readonly { path: string; content: string }[],
  options: { replace?: boolean } = {},
): Promise<HarringtonFile[]> {
  const { replace = true } = options;
  const db = await openDb();
  const now = Date.now();
  const rows: FileRecord[] = files
    .filter((file) => file.path.trim().length > 0)
    .map((file) => ({
      key: `${projectId}:${cleanPath(file.path)}`,
      projectId,
      path: cleanPath(file.path),
      content: file.content,
      updatedAt: now,
    }));

  const tx = db.transaction(FILES, "readwrite");
  const store = tx.objectStore(FILES);
  if (replace) {
    const existing = await requestResult(
      store.index("by_project").getAll(projectId) as IDBRequest<FileRecord[]>,
    );
    for (const row of existing) store.delete(row.key);
  }
  for (const row of rows) store.put(row);
  await transactionDone(tx);

  await updateProject(projectId, {
    previewable: rows.some((row) => /\.html?$/i.test(row.path)),
  });

  return rows.map((row) => {
    const { key: _key, ...file } = row;
    void _key;
    return file;
  });
}

/** Paths are project-relative and cannot escape the project root. */
export function cleanPath(raw: string): string {
  return raw
    .replace(/\\/g, "/")
    .replace(/^\.?\//, "")
    .split("/")
    .filter((part) => part && part !== "." && part !== "..")
    .join("/")
    .slice(0, 240);
}

export async function saveMessages(
  projectId: string,
  messages: readonly HarringtonMessage[],
): Promise<void> {
  try {
    const db = await openDb();
    const tx = db.transaction(MESSAGES, "readwrite");
    tx.objectStore(MESSAGES).put({
      projectId,
      messages: messages.slice(-60),
      updatedAt: Date.now(),
    } satisfies MessageRecord);
    await transactionDone(tx);
  } catch {
    /* chat history is best-effort */
  }
}

export async function loadMessages(
  projectId: string,
): Promise<HarringtonMessage[]> {
  try {
    const db = await openDb();
    const tx = db.transaction(MESSAGES, "readonly");
    const row = await requestResult(
      tx.objectStore(MESSAGES).get(projectId) as IDBRequest<
        MessageRecord | undefined
      >,
    );
    return Array.isArray(row?.messages) ? row.messages : [];
  } catch {
    return [];
  }
}

export function setActiveProjectId(id: string | null): void {
  try {
    if (id) localStorage.setItem(ACTIVE_PROJECT_KEY, id);
    else localStorage.removeItem(ACTIVE_PROJECT_KEY);
  } catch {
    /* private mode */
  }
}

export function getActiveProjectId(): string | null {
  try {
    return localStorage.getItem(ACTIVE_PROJECT_KEY);
  } catch {
    return null;
  }
}
