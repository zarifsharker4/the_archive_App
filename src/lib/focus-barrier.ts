/**
 * FOCUS BARRIER — the Workspace boundary that holds while a timer runs.
 *
 * The user picks the rooms that stay shut (Zcode by default), how long the
 * barrier lasts, and which timer start arms it. State lives in `localStorage`
 * so a reload cannot shake it off, and every route change is checked by
 * `FocusBarrierGuard` in the shell.
 *
 * It is a focus tool, not a security boundary: the block is enforced by the
 * router, so opening a blocked URL in a fresh tab after the barrier's own
 * expiry, or clearing site data, ends it. Nothing is encrypted or hidden.
 */

export interface BarrierState {
  active: boolean;
  /** Epoch ms when the barrier lifts by itself, or null for "until stopped". */
  endsAt: number | null;
  /** Route prefixes that stay shut while the barrier is active. */
  blocked: string[];
  startedAt: number | null;
}

export interface BarrierDestination {
  path: string;
  label: string;
  note: string;
}

/** The rooms a barrier may seal. Zcode is the one the owner asked for. */
export const BARRIER_DESTINATIONS: BarrierDestination[] = [
  {
    path: "/dashboard/tools/zcode",
    label: "Zcode terminal",
    note: "The coding bay",
  },
  {
    path: "/dashboard/tools/cerebro",
    label: "Cerebro Studio",
    note: "Video and audio editing",
  },
  {
    path: "/dashboard/feed",
    label: "The Feed",
    note: "Posts, notes and uploads",
  },
  {
    path: "/dashboard/messages",
    label: "Messages",
    note: "Cerebro conversations",
  },
  {
    path: "/dashboard/ai",
    label: "AI Hub",
    note: "Every assistant",
  },
];

const KEY = "archive.focus-barrier.v1";

const EMPTY: BarrierState = {
  active: false,
  endsAt: null,
  blocked: [],
  startedAt: null,
};

const listeners = new Set<() => void>();

function sanitise(value: unknown): BarrierState {
  if (!value || typeof value !== "object") return { ...EMPTY };
  const row = value as Record<string, unknown>;
  const blocked = Array.isArray(row.blocked)
    ? row.blocked
        .filter((entry): entry is string => typeof entry === "string")
        .map((entry) => entry.trim())
        .filter((entry) => entry.startsWith("/dashboard/"))
        .slice(0, 8)
    : [];
  const endsAt =
    typeof row.endsAt === "number" && Number.isFinite(row.endsAt) ? row.endsAt : null;
  return {
    active: row.active === true,
    endsAt,
    blocked,
    startedAt:
      typeof row.startedAt === "number" && Number.isFinite(row.startedAt)
        ? row.startedAt
        : null,
  };
}

export function readBarrier(): BarrierState {
  let raw = "";
  try {
    raw = localStorage.getItem(KEY) ?? "";
  } catch {
    return { ...EMPTY };
  }
  if (!raw) return { ...EMPTY };
  try {
    const state = sanitise(JSON.parse(raw));
    if (state.active && state.endsAt !== null && state.endsAt <= Date.now()) {
      const cleared = { ...EMPTY };
      writeBarrier(cleared, false);
      return cleared;
    }
    return state;
  } catch {
    return { ...EMPTY };
  }
}

function writeBarrier(state: BarrierState, notify = true): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(state));
  } catch {
    /* private mode — the barrier lasts this session only */
  }
  if (notify) listeners.forEach((listener) => listener());
}

export function subscribeBarrier(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function startBarrier(blocked: string[], minutes: number | null): BarrierState {
  const state: BarrierState = {
    active: true,
    endsAt: minutes && minutes > 0 ? Date.now() + minutes * 60_000 : null,
    blocked: blocked.length ? blocked : [BARRIER_DESTINATIONS[0].path],
    startedAt: Date.now(),
  };
  writeBarrier(state);
  return state;
}

export function stopBarrier(): BarrierState {
  const state = { ...EMPTY };
  writeBarrier(state);
  return state;
}

/** True when `pathname` sits inside an active barrier's sealed area. */
export function isPathBlocked(pathname: string, state: BarrierState = readBarrier()): boolean {
  if (!state.active) return false;
  if (state.endsAt !== null && state.endsAt <= Date.now()) return false;
  return state.blocked.some(
    (prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`),
  );
}

/** Human label for a sealed destination, used in the block notice. */
export function blockedLabel(pathname: string, state: BarrierState = readBarrier()): string {
  const hit = state.blocked.find(
    (prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`),
  );
  return (
    BARRIER_DESTINATIONS.find((entry) => entry.path === hit)?.label ??
    "That room"
  );
}

export function formatBarrierLeft(state: BarrierState = readBarrier()): string {
  if (state.endsAt === null) return "until you stop it";
  const left = Math.max(0, state.endsAt - Date.now());
  const total = Math.ceil(left / 1000);
  const minutes = Math.floor(total / 60);
  const seconds = total % 60;
  return `${`${minutes}`.padStart(2, "0")}:${`${seconds}`.padStart(2, "0")}`;
}
