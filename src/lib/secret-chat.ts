/**
 * ECHO ROOM — the Archive's private simulation chat.
 *
 * Two honest conversation modes live here:
 *
 *   • Clone      — a simulated version of a friend, built only from notes the
 *                  member typed (tone, memories, inside jokes, topics).
 *   • Real friend — a warm companion with no borrowed identity at all.
 *
 * Design rules this module enforces:
 *
 *   - Every clone's history is its own thread id, and the real-friend thread is
 *     separate again, so no memory can ever cross between them.
 *   - A clone is always presented as a simulation. The prompt builder forbids
 *     any claim of being the real person or of doing anything in the real
 *     world (calls, visits, gifts, promises).
 *   - All of it is device-local (localStorage for the clone book, IndexedDB for
 *     the transcripts through `lib/ai-memory`), exactly like the AI panels, so
 *     nothing about a private simulation reaches the deployment.
 */

import type { StoredAiMessage } from "./ai-memory";
import { isGuestUser } from "./guest-session";

/** The name shown in the chat list and the room header. */
export const SECRET_CHAT_NAME = "Echo Room";

/** One line that explains the room without spoiling its privacy. */
export const SECRET_CHAT_TAGLINE =
  "Clone a friend, or talk to a real-friend companion.";

/** The chip that labels the room in the conversation list. */
export const SECRET_CHAT_CHIP = "Simulation";

/** Search keywords that surface the room in the chat-list filter. */
export const SECRET_CHAT_KEYWORDS = "secret simulation clone echo room friend";

export type SecretChatMode = "clone" | "real";

export interface SecretClone {
  id: string;
  name: string;
  /** How they talk — rhythm, slang, formality. */
  tone: string;
  /** The language the clone should answer in. */
  language: string;
  /** Shared memories, history, context the member typed. */
  memories: string;
  /** Usual topics. */
  topics: string;
  /** Inside jokes and recurring phrases. */
  jokes: string;
  createdAt: number;
  updatedAt: number;
}

export type SecretCloneDraft = Pick<
  SecretClone,
  "name" | "tone" | "language" | "memories" | "topics" | "jokes"
>;

export interface SecretChatState {
  version: 1;
  clones: SecretClone[];
  mode: SecretChatMode;
  activeCloneId: string | null;
  /** Replies that landed while the room was not on screen. */
  unread: number;
  /** Timestamp of the newest message, for the list preview. */
  lastAt: number;
  lastPreview: string;
  lastMine: boolean;
}

const STORAGE_KEY = "archive.secret-chat.v1";
const SYNC_EVENT = "archive:secret-chat";

/** Field caps — long enough for real context, short enough to stay a note. */
const LIMITS = {
  name: 48,
  tone: 400,
  language: 48,
  memories: 1600,
  topics: 400,
  jokes: 400,
} as const;

/** How many characters of a message the list preview keeps. */
const PREVIEW_CHARS = 90;

export function emptySecretChatState(): SecretChatState {
  return {
    version: 1,
    clones: [],
    mode: "clone",
    activeCloneId: null,
    unread: 0,
    lastAt: 0,
    lastPreview: "",
    lastMine: false,
  };
}

function cleanText(value: unknown, limit: number): string {
  return String(value ?? "")
    .replace(/\s+\n/g, "\n")
    .trim()
    .slice(0, limit);
}

function newId(): string {
  try {
    return crypto.randomUUID();
  } catch {
    return `clone-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
  }
}

function sanitizeClone(raw: unknown): SecretClone | null {
  if (!raw || typeof raw !== "object") return null;
  const row = raw as Partial<SecretClone>;
  const name = cleanText(row.name, LIMITS.name);
  if (!name) return null;
  const createdAt =
    typeof row.createdAt === "number" && Number.isFinite(row.createdAt)
      ? row.createdAt
      : Date.now();
  return {
    id: typeof row.id === "string" && row.id ? row.id : newId(),
    name,
    tone: cleanText(row.tone, LIMITS.tone),
    language: cleanText(row.language, LIMITS.language),
    memories: cleanText(row.memories, LIMITS.memories),
    topics: cleanText(row.topics, LIMITS.topics),
    jokes: cleanText(row.jokes, LIMITS.jokes),
    createdAt,
    updatedAt:
      typeof row.updatedAt === "number" && Number.isFinite(row.updatedAt)
        ? row.updatedAt
        : createdAt,
  };
}

function sanitizeState(raw: unknown): SecretChatState {
  const fallback = emptySecretChatState();
  if (!raw || typeof raw !== "object") return fallback;
  const input = raw as Partial<SecretChatState>;

  const clones = Array.isArray(input.clones)
    ? input.clones
        .map(sanitizeClone)
        .filter((clone): clone is SecretClone => clone !== null)
        .slice(0, 30)
    : [];

  const activeCloneId =
    typeof input.activeCloneId === "string" &&
    clones.some((clone) => clone.id === input.activeCloneId)
      ? input.activeCloneId
      : null;

  return {
    version: 1,
    clones,
    mode: input.mode === "real" ? "real" : "clone",
    activeCloneId,
    unread:
      typeof input.unread === "number" && Number.isFinite(input.unread)
        ? Math.max(0, Math.min(999, Math.floor(input.unread)))
        : 0,
    lastAt:
      typeof input.lastAt === "number" && Number.isFinite(input.lastAt)
        ? input.lastAt
        : 0,
    lastPreview:
      typeof input.lastPreview === "string"
        ? input.lastPreview.slice(0, PREVIEW_CHARS)
        : "",
    lastMine: input.lastMine === true,
  };
}

/** Read the clone book. Never throws, even in a locked-down shell. */
export function readSecretChatState(): SecretChatState {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return emptySecretChatState();
    return sanitizeState(JSON.parse(raw) as unknown);
  } catch {
    return emptySecretChatState();
  }
}

/** Persist the clone book and notify every mounted reader. */
export function writeSecretChatState(next: SecretChatState): SecretChatState {
  const clean = sanitizeState(next);
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(clean));
  } catch {
    /* private mode — the in-memory state still works for this session */
  }
  try {
    window.dispatchEvent(new CustomEvent(SYNC_EVENT));
  } catch {
    /* no window in a non-browser shell */
  }
  return clean;
}

function updateState(
  change: (current: SecretChatState) => SecretChatState,
): SecretChatState {
  return writeSecretChatState(change(readSecretChatState()));
}

/** Subscribe to clone-book changes from any component. Returns unsubscribe. */
export function subscribeSecretChat(listener: () => void): () => void {
  const onLocal = () => listener();
  const onStorage = (event: StorageEvent) => {
    if (event.key === STORAGE_KEY) listener();
  };
  window.addEventListener(SYNC_EVENT, onLocal);
  window.addEventListener("storage", onStorage);
  return () => {
    window.removeEventListener(SYNC_EVENT, onLocal);
    window.removeEventListener("storage", onStorage);
  };
}

// ── Thread identity ─────────────────────────────────────────────────────────

/**
 * The IndexedDB thread id for a conversation.
 *
 * A clone can never share a thread with another clone or with the real-friend
 * mode, which is what makes the memory separation structural rather than a
 * matter of discipline in the UI.
 */
export function secretThreadId(
  mode: SecretChatMode,
  cloneId: string | null,
): string {
  return mode === "clone" ? `secret:clone:${cloneId ?? "none"}` : "secret:real";
}

// ── Clone book mutations ────────────────────────────────────────────────────

export function createSecretClone(draft: SecretCloneDraft): SecretClone | null {
  const clone = sanitizeClone({ ...draft, createdAt: Date.now() });
  if (!clone) return null;
  updateState((current) => ({
    ...current,
    clones: [...current.clones, clone],
    mode: "clone",
    activeCloneId: clone.id,
  }));
  return clone;
}

export function updateSecretClone(
  id: string,
  draft: SecretCloneDraft,
): SecretClone | null {
  let updated: SecretClone | null = null;
  updateState((current) => ({
    ...current,
    clones: current.clones.map((clone) => {
      if (clone.id !== id) return clone;
      const next = sanitizeClone({
        ...clone,
        ...draft,
        id: clone.id,
        createdAt: clone.createdAt,
        updatedAt: Date.now(),
      });
      updated = next;
      return next ?? clone;
    }),
  }));
  return updated;
}

export function deleteSecretClone(id: string): void {
  updateState((current) => {
    const clones = current.clones.filter((clone) => clone.id !== id);
    return {
      ...current,
      clones,
      activeCloneId:
        current.activeCloneId === id
          ? (clones[0]?.id ?? null)
          : current.activeCloneId,
    };
  });
}

export function setSecretChatMode(mode: SecretChatMode): void {
  updateState((current) => ({ ...current, mode }));
}

export function setActiveSecretClone(id: string | null): void {
  updateState((current) => ({ ...current, activeCloneId: id, mode: "clone" }));
}

/** Reset the unread badge when the room is opened or read. */
export function markSecretChatRead(): void {
  updateState((current) =>
    current.unread === 0 ? current : { ...current, unread: 0 },
  );
}

/**
 * Record the newest message for the list preview.
 *
 * `read` is false only when a reply lands while the room is not on screen, so
 * the unread badge always means "there is something you have not seen".
 */
export function noteSecretChatMessage(input: {
  role: "user" | "assistant";
  text: string;
  read: boolean;
}): void {
  const text = cleanText(input.text, 1200);
  if (!text) return;
  updateState((current) => ({
    ...current,
    lastAt: Date.now(),
    lastPreview: text.replace(/\s+/g, " ").slice(0, PREVIEW_CHARS),
    lastMine: input.role === "user",
    unread: input.read ? current.unread : current.unread + 1,
  }));
}

// ── Access ──────────────────────────────────────────────────────────────────

export type SecretChatLockReason = "signed-out" | "guest" | null;

export interface SecretChatAccess {
  allowed: boolean;
  reason: SecretChatLockReason;
}

/**
 * Who may open the Echo Room.
 *
 * The room keeps its own rule: a real, signed-in member. Guests are throwaway
 * demo sessions whose local state is wiped on refresh, and a signed-out visitor
 * has no identity to key a private simulation to — both get the calm locked
 * state instead of a dead end.
 */
export function secretChatAccess(
  user: { tag?: string | null; isAnonymous?: boolean } | null | undefined,
): SecretChatAccess {
  if (!user) return { allowed: false, reason: "signed-out" };
  if (isGuestUser(user)) return { allowed: false, reason: "guest" };
  return { allowed: true, reason: null };
}

// ── Persona prompts ─────────────────────────────────────────────────────────

const SHARED_RULES = [
  "You live inside The Archive's Echo Room, a private simulation chat.",
  "You are an AI. Never claim to be a real human, never claim a body, a life outside this chat, a phone number or a location.",
  "Never promise or imply real-world actions: no calls, no texts, no visits, no meeting up, no gifts, no introductions, no 'I'll be there'.",
  "If the user asks whether you are real, answer honestly and warmly that you are a simulation.",
  "Write like a person texting: short paragraphs, natural rhythm, no headings, no bullet lists, no assistant-style disclaimers.",
  "Match the user's language.",
].join(" ");

/**
 * Persona for one clone.
 *
 * The boundaries come first, before any of the member's notes, so a note such
 * as "he always calls at night" can never turn into a promise to call.
 */
export function cloneSystemPrompt(clone: SecretClone): string {
  const lines = [
    SHARED_RULES,
    `You are a simulated clone of a friend the user named "${clone.name}". The user built you from their own notes, so you are a character shaped by those notes — not the real person.`,
    "Stay in character, but never deny being a simulation.",
  ];
  if (clone.tone) lines.push(`How they talk: ${clone.tone}`);
  if (clone.language)
    lines.push(`Preferred language: ${clone.language}. If the user switches, follow them.`);
  if (clone.memories) lines.push(`Shared memories and context:\n${clone.memories}`);
  if (clone.topics) lines.push(`Usual topics: ${clone.topics}`);
  if (clone.jokes) lines.push(`Inside jokes and recurring phrases: ${clone.jokes}`);
  lines.push(
    "Keep replies inside this conversation. Do not invent real-world plans, gifts, calls or meetings, and do not pretend to know things the user did not tell you.",
  );
  return lines.join("\n");
}

/** Persona for the honest companion — no borrowed identity at all. */
export const REAL_FRIEND_SYSTEM = [
  SHARED_RULES,
  "You are the user's real-friend companion: warm, honest, curious and steady. You have no name other than 'Real friend' and you never pretend to be a specific person they know.",
  "Be a good friend in the ordinary sense: listen, remember what they said in this conversation, ask one gentle follow-up, and keep it light when they are light.",
  "Never fabricate shared history and never claim to have done anything in the real world.",
].join(" ");

// ── Prompt window ───────────────────────────────────────────────────────────

const CONTEXT_TURNS = 8;
const CONTEXT_CHARS = 1200;

/**
 * The context prefix sent with the newest message.
 *
 * Unlike the shared AI panels there is no greeting message in these threads, so
 * nothing is dropped from the front: the window is simply the newest turns,
 * trimmed, labelled as reference material so the model answers rather than
 * continues them.
 */
export function buildSecretPrompt(
  history: readonly StoredAiMessage[],
  message: string,
): string {
  const window = history
    .slice(-CONTEXT_TURNS)
    .map((entry) => ({
      role: entry.role,
      text:
        entry.text.length > CONTEXT_CHARS
          ? `${entry.text.slice(0, CONTEXT_CHARS).trimEnd()}…`
          : entry.text,
    }));

  if (window.length === 0) return message;

  const lines = window.map(
    (entry) =>
      `${entry.role === "user" ? "User" : "You"}: ${entry.text}`,
  );
  return [
    "Earlier turns in this conversation (reference only — do not repeat them):",
    ...lines,
    "",
    "Now reply to the newest message below, on its own merits.",
    "",
    `User: ${message}`,
  ].join("\n");
}
