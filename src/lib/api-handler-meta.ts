/**
 * Master Owner API Handler — shared metadata and pure helpers.
 *
 * This module is the single source of truth for the five handler options, for
 * how each one is described to the owner, and for the list parsing/masking
 * helpers the UI and the Convex backend both need. It deliberately has **no**
 * imports at all, so it can be bundled into the browser (Master Controls UI),
 * the Convex backend (`convex/aiHandlerConfig.ts`) and plain verification
 * scripts without dragging a runtime in with it.
 *
 * Keys themselves never live here. This file only describes shape and policy;
 * the values are stored server-side in Convex.
 */

export const HANDLER_OPTIONS = [
  "henderson",
  "harrington",
  "archive",
  "game404",
  "cerebro",
  "vecna",
  "system",
] as const;

export type HandlerOption = (typeof HANDLER_OPTIONS)[number];

/** Rotation state of one key or one model. */
export type HandlerEntryStatus =
  | "active"
  | "paused"
  | "revoked"
  | "rate_limited"
  | "invalid"
  | "exhausted";

/**
 * The provider an AI key belongs to.
 *
 * `auto` (the default) lets the key's own format decide. An explicit choice
 * overrides detection, so the owner can point a key at the right endpoint even
 * when its prefix is ambiguous — and the request then goes to that provider's
 * real endpoint with that provider's auth header, never to a generic
 * OpenAI-compatible proxy.
 */
export type HandlerKeyProvider =
  | "auto"
  | "google"
  | "openai"
  | "anthropic"
  | "deepseek"
  | "openrouter";

export const KEY_PROVIDER_OPTIONS: {
  id: HandlerKeyProvider;
  label: string;
  hint: string;
}[] = [
  { id: "auto", label: "Auto-detect", hint: "Classify from the key's own format" },
  { id: "google", label: "Google (Gemini)", hint: "generativelanguage.googleapis.com · x-goog-api-key" },
  { id: "openai", label: "OpenAI", hint: "api.openai.com/v1/chat/completions" },
  { id: "anthropic", label: "Anthropic (Claude)", hint: "api.anthropic.com/v1/messages · x-api-key" },
  { id: "deepseek", label: "DeepSeek", hint: "api.deepseek.com/chat/completions" },
  { id: "openrouter", label: "OpenRouter", hint: "openrouter.ai/api/v1/chat/completions" },
];

/** Auto-resume cooldowns offered beside Pause / Revoke. */
export const PAUSE_PRESETS: { minutes: number | null; label: string }[] = [
  { minutes: null, label: "Until manual resume" },
  { minutes: 15, label: "15 minutes" },
  { minutes: 30, label: "30 minutes" },
  { minutes: 60, label: "1 hour" },
  { minutes: 360, label: "6 hours" },
  { minutes: 720, label: "12 hours" },
  { minutes: 1440, label: "24 hours" },
];

export interface HandlerKeyEntry {
  /** Stable id for edit/remove/activate operations. */
  id: string;
  /** The credential itself — server-side only, never sent to a member. */
  value: string;
  /** Optional owner note ("main", "backup batch 3", …). */
  label?: string;
  /**
   * Provider this key is routed to. Absent means auto-detect from the value.
   */
  provider?: HandlerKeyProvider;
  status: HandlerEntryStatus;
  addedAt: number;
  lastUsedAt?: number;
  lastError?: string;
  /** When a paused/revoked key becomes active again (epoch ms). */
  pausedUntil?: number;
  /** Successful calls attributed to this key. */
  uses: number;
  /** Failed calls attributed to this key. */
  failures: number;
}

export interface HandlerModelEntry {
  id: string;
  /** Provider model slug, e.g. `openai/gpt-4o-mini`. */
  value: string;
  status: HandlerEntryStatus;
  addedAt: number;
  lastUsedAt?: number;
  lastError?: string;
  uses: number;
  failures: number;
}

/** One of the five options inside the single API Handler. */
export interface HandlerOptionConfig {
  keys: HandlerKeyEntry[];
  models: HandlerModelEntry[];
  /** Key the option currently routes through (rotation cursor). */
  activeKeyId?: string;
  /** Model the option currently prefers (rotation cursor). */
  activeModelId?: string;
  updatedAt: number;
}

export interface ApiHandlerConfig {
  henderson: HandlerOptionConfig;
  harrington: HandlerOptionConfig;
  archive: HandlerOptionConfig;
  game404: HandlerOptionConfig;
  /** Cerebro Helper — the Grammar & Emotion Fixer in Cerebro / DMs. */
  cerebro: HandlerOptionConfig;
  /** Vecna — the Master Owner's operational assistant. */
  vecna: HandlerOptionConfig;
  system: HandlerOptionConfig;
}

export interface HandlerOptionMeta {
  label: string;
  /** Short badge under the tab. */
  badge: string;
  /** One-line routing policy shown under the option header. */
  routing: string;
  /** Longer explanation of keys/models/fallback behaviour. */
  detail: string;
  /** Henderson runs one key/model at a time; Harrington runs models together. */
  execution: "sequential" | "concurrent";
  /** Falls back to System-Wide AI when this option's own keys/models fail. */
  systemFallback: boolean;
  /** Placeholder hint for the key textarea. */
  keyHint: string;
  /** Default models used when the owner has not assigned any. */
  defaultModels: readonly string[];
}

/**
 * The five options, exactly as the Master Owner sees them.
 *
 * `henderson` and `harrington` describe the assistants' execution model;
 * `archive` and `game404` are product surfaces with their own credentials and a
 * System-Wide fallback; `system` is the universal fallback every option can
 * borrow from.
 */
export const OPTION_META: Record<HandlerOption, HandlerOptionMeta> = {
  henderson: {
    label: "Henderson AI",
    badge: "sequential",
    routing:
      "One key and one model at a time, in the order you list them. A rejected, expired or rate-limited key advances the cursor to the next assigned key automatically.",
    detail:
      "Henderson AI is the general reasoning/coding/study assistant. It walks its key list sequentially: active key → its models in order → next key. Keys marked invalid or exhausted are skipped until you reactivate them.",
    execution: "sequential",
    systemFallback: false,
    keyHint: "sk-or-v1-… (OpenRouter). Paste one per line to add a batch.",
    defaultModels: [
      "openai/gpt-4o-mini",
      "meta-llama/llama-3.3-70b-instruct",
      "google/gemini-2.0-flash-001",
    ],
  },
  harrington: {
    label: "Harrington AI",
    badge: "concurrent",
    routing:
      "Every assigned model is fired at the same time with the active key; the first successful reply is used and the rest are cancelled. A failing key advances to the next key.",
    detail:
      "Harrington AI is the premium builder. Concurrency keeps latency low when several models are assigned: they race, the fastest healthy one wins, and a rejected key rotates on to the next. Set the order here; the active model is tried first.",
    execution: "concurrent",
    systemFallback: true,
    keyHint: "AQ.… / AIza… (Google AI Studio) or sk-or-v1-… — one per line.",
    defaultModels: [
      "gemini-flash-latest",
      "gemini-3.1-pro-preview",
      "gemini-2.5-flash",
    ],
  },
  archive: {
    label: "Archive AI",
    badge: "own keys → system fallback",
    routing:
      "Uses its own keys and models first. If they are missing, refused or exhausted, the request continues on System-Wide AI instead of failing.",
    detail:
      "Archive AI is the in-app assistant. Give it dedicated credentials to keep its spend separate; leave it empty and it borrows System-Wide AI directly.",
    execution: "sequential",
    systemFallback: true,
    keyHint: "sk-or-v1-… (OpenRouter). One per line for a batch.",
    defaultModels: [
      "openai/gpt-4o-mini",
      "google/gemini-2.0-flash-001",
      "meta-llama/llama-3.3-70b-instruct",
    ],
  },
  cerebro: {
    label: "Cerebro Helper",
    badge: "grammar & emotion",
    routing:
      "Powers the Cerebro Helper — the Grammar & Emotion Fixer. Its own keys are tried first, then System-Wide AI, so the fixer keeps working after a key rotation.",
    detail:
      "The fixer never runs on a keystroke listener: it is called only when a member presses the fix button. Give it dedicated keys to keep its spend separate, or leave it empty and it borrows System-Wide AI.",
    execution: "sequential",
    systemFallback: true,
    keyHint: "sk-or-v1-… (OpenRouter). One per line for a batch.",
    defaultModels: [
      "openai/gpt-4o-mini",
      "anthropic/claude-3.5-haiku",
      "meta-llama/llama-3.3-70b-instruct",
    ],
  },
  vecna: {
    label: "Vecna",
    badge: "master owner assistant",
    routing:
      "Routes Vecna's natural-language planning through its own keys, then System-Wide AI. Pausing every key here stops Vecna's AI planning while the deterministic command parser keeps working.",
    detail:
      "Vecna only ever proposes allow-listed operational actions and never executes one without an explicit confirmation. Its keys are billed separately from the member-facing assistants.",
    execution: "sequential",
    systemFallback: true,
    keyHint: "sk-or-v1-… (OpenRouter). One per line.",
    defaultModels: [
      "openai/gpt-4o-mini",
      "meta-llama/llama-3.3-70b-instruct",
      "google/gemini-2.0-flash-001",
    ],
  },
  game404: {
    label: "404 Game",
    badge: "own keys → system fallback",
    routing:
      "Powers the Hard opponent on the 404 page. Its own key/model list is tried first; when it is missing or failing, the game falls back to System-Wide AI and then to the offline tactician.",
    detail:
      "Paste the OpenRouter key for the 404 Game AI here to enable model-driven play. The key is stored server-side only — the browser never receives it. Without a key the Hard opponent still plays perfectly using the built-in tactician.",
    execution: "sequential",
    systemFallback: true,
    keyHint: "sk-or-v1-… (OpenRouter 404 Game key). One per line.",
    defaultModels: [
      "openai/gpt-4o-mini",
      "google/gemini-2.0-flash-001",
      "meta-llama/llama-3.3-70b-instruct",
    ],
  },
  system: {
    label: "System-Wide AI",
    badge: "universal fallback",
    routing:
      "The global pool: used anywhere a feature has no working key of its own, and appended as the final transport for Archive AI and the 404 Game.",
    detail:
      "System-Wide AI is the app-wide safety net. Keys and models assigned here are available to every feature that can borrow a fallback, and the first active key is mirrored into the legacy system key slot so older assistants keep working.",
    execution: "sequential",
    systemFallback: false,
    keyHint: "sk-or-v1-… (OpenRouter). One per line — 3, 50 or 60+ are fine.",
    defaultModels: [
      "openai/gpt-4o-mini",
      "meta-llama/llama-3.3-70b-instruct",
      "google/gemini-2.0-flash-001",
    ],
  },
};

/** Human labels for the rotation chips. */
export const STATUS_LABEL: Record<HandlerEntryStatus, string> = {
  active: "active",
  paused: "paused",
  revoked: "revoked",
  rate_limited: "rate limited",
  invalid: "invalid",
  exhausted: "out of credit",
};

/** A status that should still be attempted during rotation. */
export function isAttemptable(status: HandlerEntryStatus): boolean {
  return status === "active" || status === "rate_limited";
}

/**
 * Entry-level attemptability, including the auto-resume timer.
 *
 * A key the owner paused (or revoked) with a cooldown becomes usable again the
 * moment `pausedUntil` passes — no manual step and, critically, no deletion. A
 * pause without a cooldown stays parked until an explicit resume.
 */
export function isEntryAttemptable(
  entry: { status: HandlerEntryStatus; pausedUntil?: number },
  now = Date.now(),
): boolean {
  if (isAttemptable(entry.status)) return true;
  if (entry.status !== "paused" && entry.status !== "revoked") return false;
  return typeof entry.pausedUntil === "number" && entry.pausedUntil <= now;
}

/** Milliseconds until an auto-resume, or null when none is scheduled. */
export function resumeInMs(
  entry: { pausedUntil?: number },
  now = Date.now(),
): number | null {
  if (typeof entry.pausedUntil !== "number") return null;
  const remaining = entry.pausedUntil - now;
  return remaining > 0 ? remaining : 0;
}

/** "59s" / "14m" / "3h 20m" — compact countdown for a key row. */
export function formatResumeIn(ms: number): string {
  const total = Math.ceil(ms / 1000);
  if (total <= 60) return `${total}s`;
  const minutes = Math.floor(total / 60);
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return rest ? `${hours}h ${rest}m` : `${hours}h`;
}

/** Explicitly parked by the owner: skipped until resumed. */
export function isPaused(status: HandlerEntryStatus): boolean {
  return status === "paused";
}

/** Permanently retired credential: listed for audit, never attempted. */
export function isRevoked(status: HandlerEntryStatus): boolean {
  return status === "revoked";
}

/** Build an empty option seeded with the option's default models. */
export function createDefaultOption(
  option: HandlerOption,
  now = 0,
): HandlerOptionConfig {
  const models = OPTION_META[option].defaultModels.map((value, index) => ({
    id: `default-model-${option}-${index}`,
    value,
    status: "active" as HandlerEntryStatus,
    addedAt: now,
    uses: 0,
    failures: 0,
  }));
  return {
    keys: [],
    models,
    activeModelId: models[0]?.id,
    updatedAt: now,
  };
}

/** The handler as it exists before the Master saves anything. */
export function defaultHandlerConfig(now = 0): ApiHandlerConfig {
  return {
    henderson: createDefaultOption("henderson", now),
    harrington: createDefaultOption("harrington", now),
    archive: createDefaultOption("archive", now),
    game404: createDefaultOption("game404", now),
    cerebro: createDefaultOption("cerebro", now),
    vecna: createDefaultOption("vecna", now),
    system: createDefaultOption("system", now),
  };
}

/**
 * Rotation order: the active entry first, then the list in the order the owner
 * added it (wrapping around). Invalid/exhausted entries keep their place in the
 * list but are filtered out by `attemptableEntries` before a request runs.
 */
export function orderedEntries<
  T extends { id: string; status: HandlerEntryStatus },
>(entries: readonly T[], activeId?: string): T[] {
  if (entries.length === 0) return [];
  const index = activeId ? entries.findIndex((entry) => entry.id === activeId) : -1;
  if (index <= 0) return [...entries];
  return [...entries.slice(index), ...entries.slice(0, index)];
}

/** Rotation order with dead entries removed (auto-resumed ones included). */
export function attemptableEntries<
  T extends { id: string; status: HandlerEntryStatus; pausedUntil?: number },
>(entries: readonly T[], activeId?: string, now = Date.now()): T[] {
  return orderedEntries(entries, activeId).filter((entry) =>
    isEntryAttemptable(entry, now),
  );
}

/** The next entry after the active one, skipping dead entries (wraps). */
export function nextAttemptableId<
  T extends { id: string; status: HandlerEntryStatus; pausedUntil?: number },
>(entries: readonly T[], activeId?: string, now = Date.now()): string | undefined {
  const usable = entries.filter((entry) => isEntryAttemptable(entry, now));
  if (usable.length === 0) return undefined;
  const ordered = orderedEntries(usable, activeId);
  const current = ordered.find((entry) => entry.id === activeId);
  const next = current
    ? ordered[(ordered.indexOf(current) + 1) % ordered.length]
    : ordered[0];
  return next?.id;
}

/**
 * Provider detection from the key's own format.
 *
 * The owner never picks a provider: the shape of the credential is the first
 * and strongest signal. Google keys (`AIza…`, `AQ.…`) are matched BEFORE the
 * generic `sk-` rule so a Google key can never be mislabelled OpenRouter.
 */
export type DetectedProvider =
  | "google"
  | "openrouter"
  | "openai"
  | "anthropic"
  | "deepseek"
  | "unknown";

export interface ProviderCandidate {
  id: DetectedProvider;
  label: string;
}

const PROVIDER_LABELS: Record<DetectedProvider, string> = {
  google: "Google Gemini",
  openrouter: "OpenRouter",
  openai: "OpenAI",
  anthropic: "Anthropic",
  deepseek: "DeepSeek",
  unknown: "Unknown",
};

/** Ordered, primary-first candidate list for a pasted credential. */
export function providerCandidates(raw: string): ProviderCandidate[] {
  const key = (raw ?? "").trim();
  const order: DetectedProvider[] = [];
  // Google first: `AIza…` (AI Studio) and `AQ.…` are unambiguous.
  if (/^AIza[0-9A-Za-z_-]{20,}$/.test(key) || /^AQ\.[0-9A-Za-z_-]{10,}$/.test(key)) {
    order.push("google");
  }
  if (/^sk-or-(v1-)?/i.test(key)) order.push("openrouter");
  if (/^sk-ant-/i.test(key)) order.push("anthropic");
  // DeepSeek's classic keys are `sk-` plus 32 hex characters; match them before
  // the generic OpenAI rule so a DeepSeek key is not sent to api.openai.com.
  if (/^sk-[a-f0-9]{32}$/i.test(key)) order.push("deepseek");
  if (/^sk-(?!or-|ant-)/i.test(key)) order.push("openai");
  // Fallback chain: try the remaining plausible transports before giving up.
  for (const provider of [
    "openrouter",
    "openai",
    "google",
    "anthropic",
    "deepseek",
  ] as const) {
    if (!order.includes(provider)) order.push(provider);
  }
  return order.map((id) => ({ id, label: PROVIDER_LABELS[id] }));
}

/** The single best-matching provider for a credential, without any network call. */
export function detectProvider(raw: string): ProviderCandidate {
  return providerCandidates(raw)[0];
}

/** `sk-or-v1-abcd…wxyz` — safe to render in a dashboard row. */
export function maskKey(value: string): string {
  const key = (value ?? "").trim();
  if (!key) return "—";
  // OpenRouter keys get the exact preview the owner asked for:
  // `sk-or-v1-****…****`. Other credentials keep a shorter generic hint.
  if (key.startsWith("sk-or-v1-")) return `sk-or-v1-****…${key.slice(-4)}`;
  if (key.length <= 12) return `${key.slice(0, 2)}…${key.slice(-2)}`;
  return `${key.slice(0, 6)}…${key.slice(-4)}`;
}

function cleanCredential(raw: string): string {
  let value = raw.trim();
  if (
    (value.startsWith('"') && value.endsWith('"')) ||
    (value.startsWith("'") && value.endsWith("'"))
  ) {
    value = value.slice(1, -1);
  }
  value = value.replace(/^bearer\s+/i, "");
  return value.replace(/\s+/g, "");
}

/**
 * Parse a pasted key batch.
 *
 * Owners import keys by pasting a column out of a spreadsheet or a text file, so
 * newlines, commas, semicolons and stray spaces all separate entries. Quotes and
 * a copied `Bearer ` prefix are stripped because either one makes `fetch` reject
 * the `Authorization` header outright. Duplicates collapse, so pasting the same
 * batch twice cannot double-bill a key.
 */
export function parseKeyList(raw: string): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const piece of (raw ?? "").split(/[\s,;]+/)) {
    const key = cleanCredential(piece);
    if (key.length < 8 || seen.has(key)) continue;
    seen.add(key);
    out.push(key);
    if (out.length >= 500) break;
  }
  return out;
}

const MODEL_SLUG_RE = /^[A-Za-z0-9][A-Za-z0-9._:/-]{0,120}$/;

/** Parse a pasted model batch (`openai/gpt-4o-mini`, one per line or comma). */
export function parseModelList(raw: string): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const piece of (raw ?? "").split(/[\s,;]+/)) {
    const model = piece.trim();
    if (!MODEL_SLUG_RE.test(model) || seen.has(model)) continue;
    seen.add(model);
    out.push(model);
    if (out.length >= 60) break;
  }
  return out;
}

/** Shape used by the verification script and the server-side plan builder. */
export interface HandlerPlan {
  keys: HandlerKeyEntry[];
  models: HandlerModelEntry[];
  execution: "sequential" | "concurrent";
}

/**
 * Everything a request needs from one option: usable keys in rotation order and
 * models in preference order (falling back to the option defaults).
 */
export function handlerPlanFor(
  option: HandlerOption,
  config: HandlerOptionConfig,
): HandlerPlan {
  const models = attemptableEntries(config.models, config.activeModelId);
  const fallbackModels = OPTION_META[option].defaultModels;
  return {
    keys: attemptableEntries(config.keys, config.activeKeyId),
    models:
      models.length > 0
        ? models
        : fallbackModels.map((value, index) => ({
            id: `fallback-model-${option}-${index}`,
            value,
            status: "active" as HandlerEntryStatus,
            addedAt: 0,
            uses: 0,
            failures: 0,
          })),
    execution: OPTION_META[option].execution,
  };
}
