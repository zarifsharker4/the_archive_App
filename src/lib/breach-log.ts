/**
 * DEMOGORGON BREACH ALERTS — the device-local security log.
 *
 * Every notable security event is appended here and nowhere else:
 *   - a wrong Rift Vault passcode or unlock code,
 *   - a refused Hawkins Archive pass (not enough coins),
 *   - a refused book upload,
 *   - a stealth-partition sign of life.
 *
 * The log is per account, capped at 100 rows, validated on every read, and
 * exposed through `useBreachLog()` so the Alerts feed and the Mind Flayer
 * Activity Radar always agree. Nothing is sent to a server, and no note body,
 * passcode or book title is ever stored here.
 */

import { useSyncExternalStore } from "react";

export type BreachKind =
  | "vault"
  | "unlock"
  | "coins"
  | "upload"
  | "session"
  | "signal";

export type BreachSeverity = "low" | "medium" | "high";

export interface BreachEvent {
  id: string;
  at: number;
  kind: BreachKind;
  severity: BreachSeverity;
  /** Short, safe description — never a secret. */
  message: string;
}

const PREFIX = "archive.breach.v1:";
const MAX_EVENTS = 100;

const listeners = new Set<() => void>();
const memory = new Map<string, BreachEvent[]>();
const snapshots = new Map<string, { length: number; events: BreachEvent[] }>();

const EMPTY: BreachEvent[] = [];

function normalizeAccount(account: string): string {
  const clean = (account ?? "")
    .trim()
    .toLowerCase()
    .replace(/^@+/, "")
    .replace(/[^a-z0-9_.:-]/g, "")
    .slice(0, 96);
  return clean || "guest";
}

function keyOf(account: string): string {
  return PREFIX + normalizeAccount(account);
}

function readEvents(account: string): BreachEvent[] {
  const key = keyOf(account);
  if (memory.has(key)) return memory.get(key) ?? EMPTY;
  let raw = "";
  try {
    raw = localStorage.getItem(key) ?? "";
  } catch {
    raw = "";
  }
  if (!raw) {
    memory.set(key, EMPTY);
    return EMPTY;
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    memory.set(key, EMPTY);
    return EMPTY;
  }
  if (!Array.isArray(parsed)) {
    memory.set(key, EMPTY);
    return EMPTY;
  }
  const events = parsed
    .filter((row): row is Record<string, unknown> => !!row && typeof row === "object")
    .map((row): BreachEvent | null => {
      if (typeof row.id !== "string" || !row.id) return null;
      if (typeof row.at !== "number" || !Number.isFinite(row.at)) return null;
      if (typeof row.message !== "string" || !row.message) return null;
      const kind: BreachKind =
        row.kind === "vault" ||
        row.kind === "unlock" ||
        row.kind === "coins" ||
        row.kind === "upload" ||
        row.kind === "session" ||
        row.kind === "signal"
          ? row.kind
          : "session";
      const severity: BreachSeverity =
        row.severity === "high" || row.severity === "medium"
          ? row.severity
          : "low";
      return {
        id: row.id.slice(0, 64),
        at: row.at,
        kind,
        severity,
        message: row.message.slice(0, 160),
      };
    })
    .filter((event): event is BreachEvent => event !== null)
    .slice(0, MAX_EVENTS);
  memory.set(key, events);
  return events;
}

function persist(account: string, events: BreachEvent[]): void {
  const key = keyOf(account);
  memory.set(key, events);
  try {
    localStorage.setItem(key, JSON.stringify(events));
  } catch {
    /* private mode — the in-memory log still works this session */
  }
  snapshots.delete(key);
  for (const listener of listeners) listener();
}

export function subscribeBreachLog(listener: () => void): () => void {
  listeners.add(listener);
  if (typeof window === "undefined") return () => listeners.delete(listener);
  const onStorage = (event: StorageEvent) => {
    if (event.key !== null && !event.key.startsWith(PREFIX)) return;
    if (event.key === null) memory.clear();
    else memory.delete(event.key);
    snapshots.clear();
    for (const current of listeners) current();
  };
  window.addEventListener("storage", onStorage);
  return () => {
    listeners.delete(listener);
    window.removeEventListener("storage", onStorage);
  };
}

/**
 * Read the log for one account. The array identity only changes when the log
 * does, which keeps `useSyncExternalStore` renders stable.
 */
export function getBreachLog(account: string): BreachEvent[] {
  const key = keyOf(account);
  const events = readEvents(account);
  const cached = snapshots.get(key);
  if (cached && cached.events === events) return cached.events;
  snapshots.set(key, { length: events.length, events });
  return events;
}

export function useBreachLog(account: string): BreachEvent[] {
  return useSyncExternalStore(
    subscribeBreachLog,
    () => getBreachLog(account),
    () => EMPTY,
  );
}

/** Append one event. Newest first, capped, with a safe generated id. */
export function logBreach(
  account: string,
  event: {
    kind: BreachKind;
    message: string;
    severity?: BreachSeverity;
  },
): BreachEvent {
  const entry: BreachEvent = {
    id: `b_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`,
    at: Date.now(),
    kind: event.kind,
    severity: event.severity ?? "low",
    message: event.message.slice(0, 160),
  };
  const next = [entry, ...readEvents(account)].slice(0, MAX_EVENTS);
  persist(account, next);
  return entry;
}

export function clearBreachLog(account: string): void {
  persist(account, []);
}

export const BREACH_KIND_LABEL: Record<BreachKind, string> = {
  vault: "Rift Vault",
  unlock: "Unlock attempt",
  coins: "Coin gate",
  upload: "Upload refused",
  session: "Session",
  signal: "Hawkins Signal",
};
