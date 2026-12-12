/**
 * GHOST MODE — the Pro / Ultra stealth partition.
 *
 * Everything here is deliberately local to this browser and this account:
 *
 *   - `hiddenThreads` — @tags of *real* Cerebro conversations the owner has
 *     moved into the stealth partition. Only the tag string is stored; message
 *     content is never read, copied or cached by this module.
 *   - `clones` — decoy friends cloned from their public directory identity
 *     (display name, avatar, @tag). No real conversation is opened, merged or
 *     linked; the clone is a separate local identity.
 *   - `threads` — simulated back-and-forth messages for each clone. They are
 *     written and read here only and are never sent to Convex.
 *
 * Isolation is structural: normal chats live in Convex (`messages`), real
 * secret chats stay in Convex and are merely filtered out of the normal list,
 * and cloned threads exist only in this module. Nothing in this file can write
 * to another user's data.
 *
 * The store is per account (`archive.ghost.v1:<account>`), validated on every
 * read, and exposed through `useGhost()` so every surface re-renders together.
 */

import { useSyncExternalStore } from "react";

// ── Types ─────────────────────────────────────────────────────────────────

export type GhostAuthor = "me" | "friend";

export interface GhostMessage {
  id: string;
  at: number;
  from: GhostAuthor;
  text: string;
}

/** A decoy friend cloned from a public directory profile. */
export interface GhostClone {
  id: string;
  /** The cloned account's public @tag (identity only; no thread is opened). */
  tag: string;
  displayName: string;
  /** Public avatar, when the profile has a usable image. */
  image?: string;
  createdAt: number;
  /** Marks the row as a decoy in the UI. Always true; kept explicit. */
  decoy: true;
}

export interface GhostState {
  /** Is the stealth partition currently open? */
  enabled: boolean;
  /** Real Cerebro @tags hidden from the normal conversation list. */
  hiddenThreads: string[];
  /** Decoy friends, newest last. */
  clones: GhostClone[];
  /** cloneId → simulated messages, oldest first. */
  threads: Record<string, GhostMessage[]>;
}

/** The subset of `api.referrals.me` / `api.users.currentUser` used for gating. */
export interface GhostTierUser {
  isOwner?: boolean | null;
  isSecondaryOwner?: boolean | null;
  isPremium?: boolean | null;
  isProActive?: boolean | null;
  proUnlocked?: boolean | null;
  ownerId?: string | null;
  _id?: string | null;
  tag?: string | null;
}

// ── Limits ────────────────────────────────────────────────────────────────

const STORAGE_PREFIX = "archive.ghost.v1:";
const MAX_CLONES = 50;
const MAX_MESSAGES = 300;
const MAX_TEXT = 2000;
const MAX_HIDDEN = 200;

// ── Store plumbing ────────────────────────────────────────────────────────

const listeners = new Set<() => void>();

/**
 * Snapshot cache. `useSyncExternalStore` requires `getSnapshot` to return the
 * same object until the underlying data actually changes, so parsed state is
 * memoised against the raw string that produced it.
 */
const snapshots = new Map<string, { raw: string; state: GhostState }>();

/** Write-through cache so private mode / quota errors cannot lose a change. */
const memory = new Map<string, string>();

const EMPTY: GhostState = {
  enabled: false,
  hiddenThreads: [],
  clones: [],
  threads: {},
};

function emptyState(): GhostState {
  return { enabled: false, hiddenThreads: [], clones: [], threads: {} };
}

/** Account key for storage: the stable Convex id, else the @tag, else guest. */
export function ghostAccountKey(
  user: GhostTierUser | null | undefined,
): string {
  const raw = user?.ownerId || user?._id || user?.tag || "guest";
  return normalizeAccount(raw);
}

function normalizeAccount(value: string): string {
  const clean = value
    .trim()
    .toLowerCase()
    .replace(/^@+/, "")
    .replace(/[^a-z0-9_.:-]/g, "")
    .slice(0, 96);
  return clean || "guest";
}

function storageKey(account: string): string {
  return STORAGE_PREFIX + normalizeAccount(account);
}

/** Normalise an @tag for comparisons (no leading @, lower case). */
export function normalizeGhostTag(tag: string | null | undefined): string {
  return (tag ?? "").trim().toLowerCase().replace(/^@+/, "");
}

function readRaw(key: string): string {
  if (memory.has(key)) return memory.get(key) ?? "";
  try {
    return localStorage.getItem(key) ?? "";
  } catch {
    return "";
  }
}

function writeRaw(key: string, raw: string): boolean {
  memory.set(key, raw);
  try {
    localStorage.setItem(key, raw);
    return true;
  } catch {
    // Private mode / quota: the in-memory copy still keeps this session
    // coherent, it just will not survive a reload.
    return false;
  }
}

function isHttpOrDataImage(value: string): boolean {
  return /^(https:\/\/|data:image\/)/i.test(value);
}

function readImage(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > 2048) return undefined;
  return isHttpOrDataImage(trimmed) ? trimmed : undefined;
}

function readMessage(value: unknown): GhostMessage | null {
  if (!value || typeof value !== "object") return null;
  const row = value as Record<string, unknown>;
  if (typeof row.id !== "string" || !row.id) return null;
  if (typeof row.at !== "number" || !Number.isFinite(row.at)) return null;
  if (row.from !== "me" && row.from !== "friend") return null;
  if (typeof row.text !== "string") return null;
  const text = row.text.slice(0, MAX_TEXT);
  if (!text.trim()) return null;
  return { id: row.id.slice(0, 64), at: row.at, from: row.from, text };
}

function readClone(value: unknown): GhostClone | null {
  if (!value || typeof value !== "object") return null;
  const row = value as Record<string, unknown>;
  if (typeof row.id !== "string" || !row.id) return null;
  if (typeof row.tag !== "string" || !normalizeGhostTag(row.tag)) return null;
  const displayName =
    typeof row.displayName === "string" && row.displayName.trim()
      ? row.displayName.trim().slice(0, 80)
      : `@${normalizeGhostTag(row.tag)}`;
  return {
    id: row.id.slice(0, 64),
    tag: row.tag.trim().slice(0, 60),
    displayName,
    image: readImage(row.image),
    createdAt:
      typeof row.createdAt === "number" && Number.isFinite(row.createdAt)
        ? row.createdAt
        : 0,
    decoy: true,
  };
}

/** Parse stored JSON defensively. Anything malformed degrades to empty. */
function parseState(raw: string): GhostState {
  if (!raw) return emptyState();
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    return emptyState();
  }
  if (!data || typeof data !== "object") return emptyState();
  const row = data as Record<string, unknown>;

  const hiddenThreads = Array.isArray(row.hiddenThreads)
    ? Array.from(
        new Set(
          row.hiddenThreads
            .filter((tag): tag is string => typeof tag === "string")
            .map(normalizeGhostTag)
            .filter(Boolean),
        ),
      ).slice(0, MAX_HIDDEN)
    : [];

  const clones: GhostClone[] = Array.isArray(row.clones)
    ? row.clones
        .map(readClone)
        .filter((clone): clone is GhostClone => clone !== null)
        .slice(0, MAX_CLONES)
    : [];

  const threads: Record<string, GhostMessage[]> = {};
  if (row.threads && typeof row.threads === "object") {
    const source = row.threads as Record<string, unknown>;
    for (const clone of clones) {
      const list = source[clone.id];
      if (!Array.isArray(list)) continue;
      const messages = list
        .map(readMessage)
        .filter((message): message is GhostMessage => message !== null)
        .slice(-MAX_MESSAGES);
      if (messages.length > 0) threads[clone.id] = messages;
    }
  }

  return {
    enabled: row.enabled === true,
    hiddenThreads,
    clones,
    threads,
  };
}

function getState(account: string): GhostState {
  const key = storageKey(account);
  const raw = readRaw(key);
  const cached = snapshots.get(key);
  if (cached && cached.raw === raw) return cached.state;
  const state = parseState(raw);
  snapshots.set(key, { raw, state });
  return state;
}

function commit(account: string, state: GhostState): void {
  const key = storageKey(account);
  const raw = JSON.stringify(state);
  writeRaw(key, raw);
  snapshots.set(key, { raw, state });
  for (const listener of listeners) listener();
}

function update(
  account: string,
  change: (state: GhostState) => GhostState,
): GhostState {
  const current = getState(account);
  const next = change(current);
  commit(account, next);
  return next;
}

export function subscribeGhost(listener: () => void): () => void {
  listeners.add(listener);
  if (typeof window === "undefined") return () => listeners.delete(listener);

  // Another tab changed the store: drop the in-memory mirror and re-render from
  // whichever copy is newest.
  const onStorage = (event: StorageEvent) => {
    if (event.key !== null && !event.key.startsWith(STORAGE_PREFIX)) return;
    if (event.key === null) memory.clear();
    else memory.delete(event.key);
    for (const current of listeners) current();
  };
  window.addEventListener("storage", onStorage);
  return () => {
    listeners.delete(listener);
    window.removeEventListener("storage", onStorage);
  };
}

/**
 * Read the stealth partition for one account. The returned object is stable
 * until something actually changes, so it is safe for renders and selectors.
 */
export function useGhost(account: string): GhostState {
  return useSyncExternalStore(
    subscribeGhost,
    () => getState(account),
    () => EMPTY,
  );
}

export function getGhostState(account: string): GhostState {
  return getState(account);
}

// ── Tier gate ─────────────────────────────────────────────────────────────

/**
 * Pro and Ultra (Co-Owner / Dungeon Master) hold the stealth partition.
 * `isPremium` covers an invitation or PIN grant even while the account is
 * parked in Standard mode; `isProActive` covers a live Premium session.
 */
export function canUseGhost(
  me: GhostTierUser | null | undefined,
): boolean {
  if (!me) return false;
  return !!(
    me.isOwner ||
    me.isSecondaryOwner ||
    me.isPremium ||
    me.isProActive ||
    me.proUnlocked
  );
}

// ── Mutations ─────────────────────────────────────────────────────────────

export function setGhostEnabled(account: string, enabled: boolean): void {
  update(account, (state) =>
    state.enabled === enabled ? state : { ...state, enabled },
  );
}

export function toggleGhost(account: string): boolean {
  const next = update(account, (state) => ({
    ...state,
    enabled: !state.enabled,
  }));
  return next.enabled;
}

/** Move a real Cerebro thread into / out of the stealth partition. */
export function setThreadHidden(
  account: string,
  tag: string,
  hidden: boolean,
): void {
  const normalized = normalizeGhostTag(tag);
  if (!normalized) return;
  update(account, (state) => {
    const present = state.hiddenThreads.includes(normalized);
    if (hidden === present) return state;
    return {
      ...state,
      hiddenThreads: hidden
        ? [...state.hiddenThreads, normalized].slice(-MAX_HIDDEN)
        : state.hiddenThreads.filter((entry) => entry !== normalized),
    };
  });
}

export function isThreadHidden(account: string, tag: string): boolean {
  return getState(account).hiddenThreads.includes(normalizeGhostTag(tag));
}

function newId(prefix: string): string {
  return `${prefix}_${Date.now().toString(36)}_${Math.random()
    .toString(36)
    .slice(2, 10)}`;
}

/**
 * Clone a public directory profile into a decoy thread.
 *
 * Only public identity is copied (display name, avatar, @tag). Re-cloning an
 * existing tag returns the existing clone instead of duplicating it.
 */
export function addGhostClone(
  account: string,
  friend: { tag: string; displayName?: string | null; image?: string | null },
): string | null {
  const tag = (friend.tag ?? "").trim();
  if (!normalizeGhostTag(tag)) return null;

  const target = normalizeGhostTag(tag);
  const existing = getState(account).clones.find(
    (clone) => normalizeGhostTag(clone.tag) === target,
  );
  if (existing) return existing.id;

  const clone: GhostClone = {
    id: newId("clone"),
    tag: tag.slice(0, 60),
    displayName:
      (friend.displayName ?? "").trim().slice(0, 80) ||
      `@${normalizeGhostTag(tag)}`,
    image: readImage(friend.image),
    createdAt: Date.now(),
    decoy: true,
  };

  update(account, (state) => ({
    ...state,
    clones: [...state.clones, clone].slice(-MAX_CLONES),
  }));
  return clone.id;
}

export function removeGhostClone(account: string, cloneId: string): void {
  update(account, (state) => {
    if (!state.clones.some((clone) => clone.id === cloneId)) return state;
    const threads = { ...state.threads };
    delete threads[cloneId];
    return {
      ...state,
      clones: state.clones.filter((clone) => clone.id !== cloneId),
      threads,
    };
  });
}

/** Append one simulated message to a clone thread. */
export function addGhostMessage(
  account: string,
  cloneId: string,
  from: GhostAuthor,
  body: string,
): GhostMessage | null {
  const text = (body ?? "").trim().slice(0, MAX_TEXT);
  if (!text) return null;
  if (from !== "me" && from !== "friend") return null;

  const state = getState(account);
  if (!state.clones.some((clone) => clone.id === cloneId)) return null;

  const message: GhostMessage = {
    id: newId("gm"),
    at: Date.now(),
    from,
    text,
  };

  update(account, (current) => ({
    ...current,
    threads: {
      ...current.threads,
      [cloneId]: [...(current.threads[cloneId] ?? []), message].slice(
        -MAX_MESSAGES,
      ),
    },
  }));
  return message;
}

export function clearGhostThread(account: string, cloneId: string): void {
  update(account, (state) => {
    if (!state.threads[cloneId]) return state;
    const threads = { ...state.threads };
    delete threads[cloneId];
    return { ...state, threads };
  });
}
