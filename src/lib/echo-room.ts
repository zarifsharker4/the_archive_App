/**
 * ECHO ROOM — the sandbox chat and its Cerebro mirror.
 *
 * Two separate stores live here on purpose:
 *
 *   1. `threads` — the sandbox. Real-friend conversations and cloned-friend
 *      personas are written here and nowhere else. Nothing in this store is
 *      ever read by Cerebro, so a sandbox message can never leak into a real
 *      thread.
 *   2. `mirrors` — the one-way window. When the member sends a message AS a
 *      cloned friend persona, a copy of that persona message is written to the
 *      mirror list that Cerebro renders under the cloned friend's name. The
 *      sandbox transcript still stays inside the Echo Room.
 *
 * Everything is device-local (localStorage), exactly like the rest of the
 * private simulation surfaces.
 */

export interface EchoMessage {
  id: string;
  from: "me" | "friend";
  text: string;
  at: number;
}

export interface EchoFriend {
  id: string;
  name: string;
  /** Optional @tag or social handle the friend is known by. */
  tag: string;
  /** A cloned persona is the one that may appear in Cerebro. */
  clone: boolean;
  /** Free notes that shape the persona (never sent to a server). */
  notes: string;
  createdAt: number;
}

export interface EchoMirrorThread {
  friendId: string;
  name: string;
  tag: string;
  lastText: string;
  lastAt: number;
  messages: EchoMessage[];
}

export interface EchoState {
  version: 1;
  friends: EchoFriend[];
  threads: Record<string, EchoMessage[]>;
  mirrors: EchoMirrorThread[];
}

const STORAGE_KEY = "archive.echo-room.v1";
const SYNC_EVENT = "archive:echo-room";
const MAX_MESSAGES = 300;

/** Frozen empty state, so an empty store always yields the same identity. */
const EMPTY_ECHO_STATE: EchoState = Object.freeze({
  version: 1,
  friends: [],
  threads: {},
  mirrors: [],
}) as EchoState;

export function emptyEchoState(): EchoState {
  return { version: 1, friends: [], threads: {}, mirrors: [] };
}

function newId(prefix: string): string {
  try {
    return `${prefix}_${crypto.randomUUID()}`;
  } catch {
    return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
  }
}

function clean(value: unknown, limit: number): string {
  return String(value ?? "").trim().slice(0, limit);
}

function sanitize(raw: unknown): EchoState {
  const fallback = emptyEchoState();
  if (!raw || typeof raw !== "object") return fallback;
  const input = raw as Partial<EchoState>;
  const friends = Array.isArray(input.friends)
    ? input.friends
        .filter((row): row is EchoFriend => !!row && typeof row === "object")
        .map<EchoFriend | null>((row) => {
          const name = clean(row.name, 48);
          if (!name) return null;
          return {
            id: typeof row.id === "string" && row.id ? row.id : newId("friend"),
            name,
            tag: clean(row.tag, 48),
            clone: row.clone === true,
            notes: clean(row.notes, 800),
            createdAt:
              typeof row.createdAt === "number" && Number.isFinite(row.createdAt)
                ? row.createdAt
                : Date.now(),
          };
        })
        .filter((row): row is EchoFriend => row !== null)
        .slice(0, 40)
    : [];

  const threads: Record<string, EchoMessage[]> = {};
  if (input.threads && typeof input.threads === "object") {
    for (const friend of friends) {
      const rows = (input.threads as Record<string, unknown>)[friend.id];
      if (!Array.isArray(rows)) continue;
      threads[friend.id] = rows
        .filter((row): row is EchoMessage => !!row && typeof row === "object")
        .map<EchoMessage | null>((row) => {
          const text = clean(row.text, 2000);
          if (!text) return null;
          return {
            id: typeof row.id === "string" && row.id ? row.id : newId("msg"),
            from: row.from === "friend" ? "friend" : "me",
            text,
            at:
              typeof row.at === "number" && Number.isFinite(row.at)
                ? row.at
                : Date.now(),
          };
        })
        .filter((row): row is EchoMessage => row !== null)
        .slice(-MAX_MESSAGES);
    }
  }

  const mirrors = Array.isArray(input.mirrors)
    ? input.mirrors
        .filter((row): row is EchoMirrorThread => !!row && typeof row === "object")
        .map<EchoMirrorThread | null>((row) => {
          const name = clean(row.name, 48);
          if (!name || typeof row.friendId !== "string") return null;
          const messages = Array.isArray(row.messages)
            ? row.messages
                .filter((m): m is EchoMessage => !!m && typeof m === "object")
                .map<EchoMessage | null>((m) => {
                  const text = clean(m.text, 2000);
                  if (!text) return null;
                  return {
                    id: typeof m.id === "string" && m.id ? m.id : newId("msg"),
                    from: "friend" as const,
                    text,
                    at: typeof m.at === "number" && Number.isFinite(m.at) ? m.at : Date.now(),
                  };
                })
                .filter((m): m is EchoMessage => m !== null)
                .slice(-MAX_MESSAGES)
            : [];
          return {
            friendId: row.friendId,
            name,
            tag: clean(row.tag, 48),
            lastText: clean(row.lastText, 200) || messages[messages.length - 1]?.text.slice(0, 200) || "",
            lastAt:
              typeof row.lastAt === "number" && Number.isFinite(row.lastAt)
                ? row.lastAt
                : (messages[messages.length - 1]?.at ?? Date.now()),
            messages,
          };
        })
        .filter((row): row is EchoMirrorThread => row !== null)
        .slice(0, 40)
    : [];

  return { version: 1, friends, threads, mirrors };
}

/**
 * Snapshot cache.
 *
 * `useSyncExternalStore` calls its `getSnapshot` after every commit and compares
 * the result with `Object.is`. Parsing the stored JSON on each call returned a
 * brand-new object every time, so React saw a changed snapshot on every render:
 * it forced another render, the next commit compared again, and the dashboard
 * never settled. That loop is React error #185 ("Maximum update depth
 * exceeded") right after the session verified.
 *
 * The parsed state is therefore memoised against the exact raw string that
 * produced it. Identical storage returns the identical object until something
 * actually writes, which is what the subscription contract requires.
 */
let cachedRaw: string | null = null;
let cachedState: EchoState | null = null;

export function readEchoState(): EchoState {
  let raw = "";
  try {
    raw = localStorage.getItem(STORAGE_KEY) ?? "";
  } catch {
    /* private mode: nothing can be stored, so the state is always empty */
    return EMPTY_ECHO_STATE;
  }

  if (cachedState !== null && cachedRaw === raw) return cachedState;

  let next = EMPTY_ECHO_STATE;
  if (raw) {
    try {
      next = sanitize(JSON.parse(raw) as unknown);
    } catch {
      next = EMPTY_ECHO_STATE;
    }
  }

  cachedRaw = raw;
  cachedState = next;
  return next;
}

function write(next: EchoState): EchoState {
  const clean = sanitize(next);
  const raw = JSON.stringify(clean);
  try {
    localStorage.setItem(STORAGE_KEY, raw);
  } catch {
    /* private mode: the in-memory state still works this session */
  }
  // Keep the snapshot cache in step with the write, so the listeners that this
  // write notifies read the new state (and the same object) immediately.
  cachedRaw = raw;
  cachedState = clean;
  try {
    window.dispatchEvent(new CustomEvent(SYNC_EVENT));
  } catch {
    /* no window */
  }
  return clean;
}

export function subscribeEchoRoom(listener: () => void): () => void {
  const local = () => listener();
  const storage = (event: StorageEvent) => {
    if (event.key === STORAGE_KEY) listener();
  };
  window.addEventListener(SYNC_EVENT, local);
  window.addEventListener("storage", storage);
  return () => {
    window.removeEventListener(SYNC_EVENT, local);
    window.removeEventListener("storage", storage);
  };
}

export function addEchoFriend(input: {
  name: string;
  tag?: string;
  clone: boolean;
  notes?: string;
}): EchoFriend | null {
  const name = clean(input.name, 48);
  if (!name) return null;
  const state = readEchoState();
  const friend: EchoFriend = {
    id: newId("friend"),
    name,
    tag: clean(input.tag, 48),
    clone: input.clone === true,
    notes: clean(input.notes, 800),
    createdAt: Date.now(),
  };
  write({ ...state, friends: [...state.friends, friend], threads: { ...state.threads, [friend.id]: [] } });
  return friend;
}

export function removeEchoFriend(friendId: string): void {
  const state = readEchoState();
  const threads = { ...state.threads };
  delete threads[friendId];
  write({
    ...state,
    friends: state.friends.filter((friend) => friend.id !== friendId),
    threads,
    mirrors: state.mirrors.filter((mirror) => mirror.friendId !== friendId),
  });
}

/**
 * Send one message in the sandbox.
 *
 * `from: "friend"` only writes to the mirror when the friend is a cloned
 * persona; a real friend thread can never surface in Cerebro.
 */
export function sendEchoMessage(
  friendId: string,
  from: "me" | "friend",
  text: string,
): EchoMessage | null {
  const body = clean(text, 2000);
  if (!body) return null;
  const state = readEchoState();
  const friend = state.friends.find((row) => row.id === friendId);
  if (!friend) return null;

  const message: EchoMessage = { id: newId("msg"), from, text: body, at: Date.now() };
  const thread = [...(state.threads[friendId] ?? []), message].slice(-MAX_MESSAGES);

  let mirrors = state.mirrors;
  if (from === "friend" && friend.clone) {
    const existing = mirrors.find((row) => row.friendId === friendId);
    const nextMirror: EchoMirrorThread = {
      friendId,
      name: friend.name,
      tag: friend.tag,
      lastText: body.slice(0, 200),
      lastAt: message.at,
      messages: [...(existing?.messages ?? []), message].slice(-MAX_MESSAGES),
    };
    mirrors = existing
      ? mirrors.map((row) => (row.friendId === friendId ? nextMirror : row))
      : [nextMirror, ...mirrors];
  }

  write({ ...state, threads: { ...state.threads, [friendId]: thread }, mirrors });
  return message;
}

export function clearEchoThread(friendId: string): void {
  const state = readEchoState();
  write({ ...state, threads: { ...state.threads, [friendId]: [] } });
}

/** Remove one mirrored persona thread from Cerebro (the sandbox keeps its copy). */
export function removeEchoMirror(friendId: string): void {
  const state = readEchoState();
  write({ ...state, mirrors: state.mirrors.filter((row) => row.friendId !== friendId) });
}
