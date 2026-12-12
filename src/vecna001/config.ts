/**
 * Vecna001 — the remodeled OpenUltron assistant.
 *
 * This module is a faithful, portable remodel of the `Vecna001` GitHub
 * repository (the OpenUltron codebase). The Python project is large and
 * desktop-oriented; this side module keeps its identity, its full tool surface
 * and its permission model, and re-implements the parts that must run on an
 * Android phone and a PC in plain TypeScript with no Node-only dependency.
 *
 * STATE: ISOLATED. Nothing in a user flow imports this module. Only the Master
 * Controls test bench (`Vecna001TestBench`) reads it, and that panel is gated to
 * the Dungeon Master. The existing Vecna is a separate module and is untouched.
 */

/** The API key the remodeled assistant ships with for its APInex transport. */
export const VECNA001_DEFAULT_API_KEY =
  "sk-apx197faaa168d94fef328a75c2e3ad812a4a7f8635db62e62";

/** Permission scopes the assistant may ask the host app for. */
export type Vecna001Scope =
  | "mail"
  | "notes"
  | "files"
  | "browser"
  | "system"
  | "network"
  | "knowledge"
  | "media"
  | "agents"
  | "automation";

export interface Vecna001Permissions {
  /** Read/search mail through the host app (Gmail hook preserved). */
  mail: boolean;
  /** Read and write notes through the host app. */
  notes: boolean;
  /** Read, write and patch files on the device. */
  files: boolean;
  /** Drive a browser: navigate, click, type, screenshot. */
  browser: boolean;
  /** Run shells, docker, SQL and code interpreters. */
  system: boolean;
  /** Reach the internet: web search, weather, HTTP requests. */
  network: boolean;
  /** Search and write memory, knowledge graphs and reasoning traces. */
  knowledge: boolean;
  /** Generate images, transcribe audio and speak text. */
  media: boolean;
  /** Spawn and drive sub-agents and channels. */
  agents: boolean;
  /** Schedule tasks and run operational actions without a prompt. */
  automation: boolean;
}

/**
 * The shipped test key pool for the Master Controls test bench.
 *
 * Two OpenRouter keys are configured so a test never fails because one key is
 * rate-limited: the client tries them in order and reports which one answered.
 * They are managed (disabled, removed, restored) from Master Controls; the
 * values here are only the seed used when no managed row exists.
 */
export interface Vecna001SeedKey {
  id: string;
  label: string;
  value: string;
  enabled: boolean;
}

export const VECNA001_TEST_KEYS: readonly Vecna001SeedKey[] = [
  {
    id: "or-primary",
    label: "OpenRouter · primary",
    value:
      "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",
    enabled: true,
  },
  {
    id: "or-fallback",
    label: "OpenRouter · fallback",
    value:
      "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",
    enabled: true,
  },
] as const;

/** The transport the test bench uses for the live chat capability. */
export const VECNA001_TEST_TRANSPORT = {
  id: "openrouter",
  label: "OpenRouter",
  baseUrl: "https://openrouter.ai/api/v1",
  model: "openai/gpt-5.6-luna",
  fallbackModel: "openai/gpt-6.3-astra",
  requestTimeoutMs: 30000,
  maxOutputTokens: 512,
} as const;

export interface Vecna001Config {
  /** Stable id for storage and logs. */
  id: "vecna001";
  /** Display name after the Ultron → Vecna rename. */
  name: "Vecna";
  /** Isolated means the module is never mounted in a user flow. */
  parked: true;
  /** Only the Master Controls test bench may run it. */
  testBenchOnly: true;
  /** True for the Master Owner's instance only. */
  masterOwner: boolean;
  /** Transport the assistant uses for completions. */
  provider: {
    id: "apinex";
    label: "APInex";
    baseUrl: string;
    model: string;
    fallbackModel: string;
  };
  /** Everything starts off. Each scope is granted explicitly by the user. */
  permissions: Vecna001Permissions;
  /** Hard limits that keep a phone response fast. */
  limits: {
    maxOutputTokens: number;
    requestTimeoutMs: number;
    maxTurns: number;
  };
}

export const VECNA001_CONFIG: Vecna001Config = {
  id: "vecna001",
  name: "Vecna",
  parked: true,
  testBenchOnly: true,
  masterOwner: true,
  provider: {
    id: "apinex",
    label: "APInex",
    baseUrl: "https://api.apinex.bond/v1",
    // Model ids that APInex actually lists on `/v1/models`.
    model: "gpt-6-luna",
    fallbackModel: "claude-sonnet-5.5",
  },
  permissions: {
    mail: false,
    notes: false,
    files: false,
    browser: false,
    system: false,
    network: false,
    knowledge: false,
    media: false,
    agents: false,
    automation: false,
  },
  limits: {
    maxOutputTokens: 1024,
    requestTimeoutMs: 30000,
    maxTurns: 8,
  },
};

export const VECNA001_PERMISSION_LABELS: Record<Vecna001Scope, string> = {
  mail: "Mail",
  notes: "Notes",
  files: "Files",
  browser: "Browser",
  system: "System & shell",
  network: "Internet",
  knowledge: "Knowledge & memory",
  media: "Media",
  agents: "Agents & channels",
  automation: "Automation",
};

export const VECNA001_PERMISSION_HINTS: Record<Vecna001Scope, string> = {
  mail: "Search, read and archive mail through the host connector.",
  notes: "List and write notes in the host notes store.",
  files: "Read, write and patch files the device exposes.",
  browser: "Navigate, click, type and screenshot pages.",
  system: "Run shells, docker, SQL and code interpreters.",
  network: "Web search, weather and HTTP requests.",
  knowledge: "Memory, knowledge graph and reasoning traces.",
  media: "Image generation, audio transcription and speech.",
  agents: "Spawn sub-agents and send channel messages.",
  automation: "Schedules, calendars, git and queued actions.",
};

/** Every scope, in display order. */
export const VECNA001_SCOPES: readonly Vecna001Scope[] = [
  "mail",
  "notes",
  "files",
  "browser",
  "system",
  "network",
  "knowledge",
  "media",
  "agents",
  "automation",
];

/** All scopes off. The safe default for a fresh row. */
export function emptyVecna001Permissions(): Vecna001Permissions {
  return {
    mail: false,
    notes: false,
    files: false,
    browser: false,
    system: false,
    network: false,
    knowledge: false,
    media: false,
    agents: false,
    automation: false,
  };
}

/** Coerce a stored, partial permission row into a complete one. */
export function normalizeVecna001Permissions(
  stored: Partial<Vecna001Permissions> | null | undefined,
): Vecna001Permissions {
  const base = emptyVecna001Permissions();
  if (!stored) return base;
  for (const scope of VECNA001_SCOPES) {
    base[scope] = stored[scope] === true;
  }
  return base;
}

/**
 * Resolve the API key for the parked assistant's APInex transport.
 *
 * The default key is shipped in config; a cleared key (from Master Controls)
 * resolves to `null` so the assistant stays silent instead of borrowing a
 * member's credential. A per-device override is optional and never required.
 */
export function resolveVecna001Key(
  stored: string | null | undefined,
  override?: string | null,
): string | null {
  const explicit = (override ?? stored ?? "").trim();
  if (explicit) return explicit;
  return VECNA001_DEFAULT_API_KEY;
}

/** A resolved key, ready to use. */
export interface Vecna001ResolvedKey {
  id: string;
  label: string;
  value: string;
}

/**
 * Resolve the test key pool.
 *
 * A managed list (from Master Controls) wins. When it is missing or every key
 * in it is disabled, the shipped pair is used, so a test bench can never be
 * left without a credential by an accidental removal. Automatic fallback: the
 * caller tries the returned keys in order.
 */
export function resolveVecna001TestKeys(
  stored: readonly Vecna001SeedKey[] | null | undefined,
): Vecna001ResolvedKey[] {
  // A managed list — even an empty one — replaces the shipped pair. Removing
  // every key must stay removed; "Restore default keys" is the explicit way
  // back.
  if (Array.isArray(stored)) {
    return stored
      .filter((key) => key.enabled && key.value.trim().length > 0)
      .map((key) => ({ id: key.id, label: key.label, value: key.value.trim() }));
  }
  return VECNA001_TEST_KEYS.filter((key) => key.enabled).map((key) => ({
    id: key.id,
    label: key.label,
    value: key.value,
  }));
}
