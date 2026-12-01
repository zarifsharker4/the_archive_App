/**
 * Local mirror for Notebook drafts.
 *
 * Convex is the source of truth, but typing must survive a dropped connection,
 * a closed tab or a crash between keystrokes. Every edit is written here first
 * (localStorage, per note, newest wins) and cleared once the server confirms the
 * save, so reopening a note with a newer local copy restores it instead of
 * silently showing the stale server text.
 */

export interface CachedDraft {
  id: string;
  title: string;
  body: string;
  tags: string[];
  /** Millisecond timestamp of the local edit, compared to `updatedAt`. */
  at: number;
}

const KEY = "archive.notebook.drafts";
/** Keep the cache small; a note not touched in a month is dropped. */
const MAX_ENTRIES = 60;
const MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000;

function readAll(): Record<string, CachedDraft> {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return {};
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    return parsed as Record<string, CachedDraft>;
  } catch {
    return {};
  }
}

function writeAll(entries: Record<string, CachedDraft>): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(entries));
  } catch {
    /* quota or private mode — the server copy still saves normally */
  }
}

/** The newest local copy of one note, if any. */
export function readDraft(id: string): CachedDraft | null {
  const entry = readAll()[id];
  if (!entry || typeof entry.body !== "string") return null;
  return entry;
}

export function writeDraft(draft: CachedDraft): void {
  const now = Date.now();
  const entries = readAll();
  entries[draft.id] = draft;

  const fresh = Object.values(entries)
    .filter((entry) => now - (entry.at ?? 0) < MAX_AGE_MS)
    .sort((a, b) => (b.at ?? 0) - (a.at ?? 0))
    .slice(0, MAX_ENTRIES);
  const kept: Record<string, CachedDraft> = {};
  for (const entry of fresh) kept[entry.id] = entry;
  writeAll(kept);
}

/** Forget a note's local copy — the server now has that exact text. */
export function clearDraft(id: string): void {
  const entries = readAll();
  if (!(id in entries)) return;
  delete entries[id];
  writeAll(entries);
}
