import { v } from "convex/values";
import { resolveWireProvider, type WireProvider } from "./aiTransport";
import {
  HANDLER_OPTIONS,
  OPTION_META,
  createDefaultOption,
  defaultHandlerConfig,
  isAttemptable,
  isEntryAttemptable,
  orderedEntries,
  type ApiHandlerConfig,
  type HandlerEntryStatus,
  type HandlerKeyEntry,
  type HandlerModelEntry,
  type HandlerOption,
  type HandlerOptionConfig,
} from "../lib/api-handler-meta";

/**
 * Convex-side schema validators and normalisation for the Master Owner API
 * Handler.
 *
 * The *shape* lives here because both `schema.ts` and the handler module need
 * it, and duplicating a five-option nested validator is how the two definitions
 * drift. The shared, dependency-free metadata (labels, defaults, rotation
 * helpers) is imported from `src/lib/api-handler-meta.ts`, which the browser also
 * uses.
 *
 * Nothing here ever hands a key value to a non-owner: the only functions that
 * return `value` are Master-gated queries and `internalQuery` reads.
 */

export const handlerStatusValidator = v.union(
  v.literal("active"),
  v.literal("paused"),
  v.literal("revoked"),
  v.literal("rate_limited"),
  v.literal("invalid"),
  v.literal("exhausted"),
);

export const handlerKeyValidator = v.object({
  id: v.string(),
  value: v.string(),
  label: v.optional(v.string()),
  /** Explicit provider choice; absent means auto-detect from the key format. */
  provider: v.optional(v.string()),
  status: handlerStatusValidator,
  addedAt: v.number(),
  lastUsedAt: v.optional(v.number()),
  lastError: v.optional(v.string()),
  /** Epoch ms at which a paused/revoked key becomes usable again. */
  pausedUntil: v.optional(v.number()),
  uses: v.number(),
  failures: v.number(),
});

export const handlerModelValidator = v.object({
  id: v.string(),
  value: v.string(),
  status: handlerStatusValidator,
  addedAt: v.number(),
  lastUsedAt: v.optional(v.number()),
  lastError: v.optional(v.string()),
  uses: v.number(),
  failures: v.number(),
});

export const handlerOptionValidator = v.object({
  keys: v.array(handlerKeyValidator),
  models: v.array(handlerModelValidator),
  activeKeyId: v.optional(v.string()),
  activeModelId: v.optional(v.string()),
  updatedAt: v.number(),
});

/** The five options as one value, stored in a single `aiApiHandler` row. */
export const apiHandlerConfigValidator = v.object({
  henderson: handlerOptionValidator,
  harrington: handlerOptionValidator,
  archive: handlerOptionValidator,
  game404: handlerOptionValidator,
  cerebro: handlerOptionValidator,
  vecna: handlerOptionValidator,
  system: handlerOptionValidator,
});

const STATUSES: readonly HandlerEntryStatus[] = [
  "active",
  "paused",
  "revoked",
  "rate_limited",
  "invalid",
  "exhausted",
];

function asStatus(value: unknown): HandlerEntryStatus {
  return STATUSES.includes(value as HandlerEntryStatus)
    ? (value as HandlerEntryStatus)
    : "active";
}

const KEY_PROVIDERS = [
  "auto",
  "google",
  "openai",
  "anthropic",
  "deepseek",
  "openrouter",
] as const;

function asKeyProvider(raw: unknown): HandlerKeyEntry["provider"] | undefined {
  return typeof raw === "string" &&
    (KEY_PROVIDERS as readonly string[]).includes(raw)
    ? (raw as HandlerKeyEntry["provider"])
    : undefined;
}

function normalizeKey(raw: unknown): HandlerKeyEntry | null {
  if (!raw || typeof raw !== "object") return null;
  const row = raw as Record<string, unknown>;
  const value = typeof row.value === "string" ? row.value.trim() : "";
  if (!value) return null;
  const provider = asKeyProvider(row.provider);
  return {
    id: typeof row.id === "string" && row.id ? row.id : `key-${value.slice(-6)}`,
    value,
    ...(typeof row.label === "string" && row.label ? { label: row.label } : {}),
    ...(provider ? { provider } : {}),
    status: asStatus(row.status),
    addedAt: typeof row.addedAt === "number" ? row.addedAt : 0,
    ...(typeof row.lastUsedAt === "number" ? { lastUsedAt: row.lastUsedAt } : {}),
    ...(typeof row.lastError === "string" && row.lastError
      ? { lastError: row.lastError }
      : {}),
    ...(typeof row.pausedUntil === "number" ? { pausedUntil: row.pausedUntil } : {}),
    uses: typeof row.uses === "number" ? row.uses : 0,
    failures: typeof row.failures === "number" ? row.failures : 0,
  };
}

function normalizeModel(raw: unknown): HandlerModelEntry | null {
  if (!raw || typeof raw !== "object") return null;
  const row = raw as Record<string, unknown>;
  const value = typeof row.value === "string" ? row.value.trim() : "";
  if (!value) return null;
  return {
    id: typeof row.id === "string" && row.id ? row.id : `model-${value}`,
    value,
    status: asStatus(row.status),
    addedAt: typeof row.addedAt === "number" ? row.addedAt : 0,
    ...(typeof row.lastUsedAt === "number" ? { lastUsedAt: row.lastUsedAt } : {}),
    ...(typeof row.lastError === "string" && row.lastError
      ? { lastError: row.lastError }
      : {}),
    uses: typeof row.uses === "number" ? row.uses : 0,
    failures: typeof row.failures === "number" ? row.failures : 0,
  };
}

/**
 * Rebuild one option defensively.
 *
 * `schemaValidation` is off on this deployment, so a row written by an older
 * build (or hand-edited) may be missing fields. Normalisation guarantees the UI
 * and the routing code always receive a complete option instead of crashing on
 * `undefined.keys`.
 */
export function normalizeOption(
  option: HandlerOption,
  raw: unknown,
): HandlerOptionConfig {
  const row = (raw ?? {}) as Record<string, unknown>;
  const fallback = createDefaultOption(option);
  const keys = Array.isArray(row.keys)
    ? row.keys.map(normalizeKey).filter((entry): entry is HandlerKeyEntry => !!entry)
    : [];
  const models = Array.isArray(row.models)
    ? row.models
        .map(normalizeModel)
        .filter((entry): entry is HandlerModelEntry => !!entry)
    : fallback.models;

  const activeKeyId =
    typeof row.activeKeyId === "string" &&
    keys.some((entry) => entry.id === row.activeKeyId)
      ? row.activeKeyId
      : keys[0]?.id;
  const activeModelId =
    typeof row.activeModelId === "string" &&
    models.some((entry) => entry.id === row.activeModelId)
      ? row.activeModelId
      : models[0]?.id;

  return {
    keys,
    models,
    ...(activeKeyId ? { activeKeyId } : {}),
    ...(activeModelId ? { activeModelId } : {}),
    updatedAt: typeof row.updatedAt === "number" ? row.updatedAt : 0,
  };
}

/** Normalise every option of a stored row (or produce the factory default). */
export function normalizeConfig(raw: unknown): ApiHandlerConfig {
  if (!raw || typeof raw !== "object") return defaultHandlerConfig();
  const row = raw as Record<string, unknown>;
  return {
    henderson: normalizeOption("henderson", row.henderson),
    harrington: normalizeOption("harrington", row.harrington),
    archive: normalizeOption("archive", row.archive),
    game404: normalizeOption("game404", row.game404),
    cerebro: normalizeOption("cerebro", row.cerebro),
    vecna: normalizeOption("vecna", row.vecna),
    system: normalizeOption("system", row.system),
  };
}

export function isHandlerOption(value: unknown): value is HandlerOption {
  return HANDLER_OPTIONS.includes(value as HandlerOption);
}

/** Deployment-bound key names, most-preferred first, per option. */
const OPTION_ENV_KEYS: Record<HandlerOption, readonly string[]> = {
  henderson: ["HENDERSON_AI_OPENROUTER_KEY", "OPENROUTER_API_KEY"],
  harrington: [
    "HARRINGTON_AI_API_KEY",
    "HARRINGTON_GEMINI_KEY",
    "HARRINGTON_GEMINI_API_KEY",
    "GEMINI_API_KEY",
    "GOOGLE_API_KEY",
  ],
  archive: ["ARCHIVE_AI_OPENROUTER_KEY", "OPENROUTER_API_KEY"],
  /**
   * The 404 Game has one dedicated variable, plus the generic deployment key as
   * a last resort. The owner's own key — pasted in Master Controls → API
   * Handler → 404 Game — always wins over both, so the game keeps working after
   * a rotation with no redeploy.
   */
  game404: [
    "GAME_404_OPENROUTER_KEY",
    "OPENROUTER_404_GAME_KEY",
    "OPENROUTER_API_KEY",
  ],
  cerebro: ["CEREBRO_HELPER_OPENROUTER_KEY", "OPENROUTER_API_KEY"],
  vecna: ["VECNA_OPENROUTER_KEY", "OPENROUTER_API_KEY"],
  system: ["OPENROUTER_API_KEY", "SYSTEM_WIDE_OPENROUTER_KEY"],
};

/** The first bound deployment key for an option, if any. Never leaves the server. */
export function deploymentKeyFor(option: HandlerOption): string | null {
  for (const name of OPTION_ENV_KEYS[option]) {
    const raw = process.env[name];
    if (typeof raw !== "string") continue;
    const value = raw.trim();
    if (value) return value;
  }
  return null;
}

export function hasDeploymentKey(option: HandlerOption): boolean {
  return deploymentKeyFor(option) !== null;
}

/** Every deployment flag the Master dashboard displays, in one object. */
export function deploymentKeyReport(): Record<HandlerOption, boolean> {
  return {
    henderson: hasDeploymentKey("henderson"),
    harrington: hasDeploymentKey("harrington"),
    archive: hasDeploymentKey("archive"),
    game404: hasDeploymentKey("game404"),
    cerebro: hasDeploymentKey("cerebro"),
    vecna: hasDeploymentKey("vecna"),
    system: hasDeploymentKey("system"),
  };
}

/**
 * Keys a request may try for one option: the handler's own keys in rotation
 * order, then the option's deployment key. Sandboxed keys carry their `keyId`
 * so the streaming endpoint can record success/failure and rotate the cursor.
 */
export interface PlanKey {
  key: string;
  keyId?: string;
  /** Explicit provider for a handler key; absent means auto-detect. */
  provider?: string;
  label?: string;
  source: "handler" | "deployment";
}

export function keysForOption(
  option: HandlerOption,
  config: HandlerOptionConfig,
): PlanKey[] {
  const keys: PlanKey[] = [];
  const seen = new Set<string>();
  for (const entry of orderedEntries(config.keys, config.activeKeyId)) {
    // `isEntryAttemptable` honours the auto-resume clock, so a paused key
    // whose cooldown elapsed is usable here without writing to the row first.
    if (!isEntryAttemptable(entry) || seen.has(entry.value)) continue;
    seen.add(entry.value);
    keys.push({
      key: entry.value,
      keyId: entry.id,
      ...(entry.provider ? { provider: entry.provider } : {}),
      ...(entry.label ? { label: entry.label } : {}),
      source: "handler",
    });
  }
  const deployment = deploymentKeyFor(option);
  if (deployment && !seen.has(deployment)) {
    keys.push({ key: deployment, source: "deployment" });
  }
  return keys;
}

/**
 * Handler keys that can actually be sent to an OpenRouter-only module.
 *
 * The grammar fixer, the 404 Game and Cerebro images speak the OpenRouter
 * chat-completions shape only. A Google/Anthropic/OpenAI key assigned to those
 * options used to be POSTed to openrouter.ai, which answered with a rejection
 * or an out-of-credit 402 — an error about the wrong credential entirely. Such
 * keys are skipped here so the next real OpenRouter key (or the deployment's
 * env key) serves the request.
 */
export function openRouterKeysForOption(
  option: HandlerOption,
  config: HandlerOptionConfig,
): PlanKey[] {
  return keysForOption(option, config).filter((entry) => {
    const provider = resolveWireProvider(entry.provider, entry.key);
    return provider === null || provider === "openrouter";
  });
}

/**
 * First key in rotation that really belongs to `provider`.
 *
 * Legacy single-key slots (`users.openrouterApiKey`, `users.harringtonApiKey`)
 * are typed by provider: an OpenRouter slot may only ever hold an OpenRouter
 * credential, a Harrington slot only a Google one. Without this filter the
 * first key of *any* provider was mirrored into the OpenRouter slot, so adding
 * a Google key to System-Wide AI made every OpenRouter-only module (grammar
 * fixer, Cerebro images, Vecna) send a Gemini key to openrouter.ai and report a
 * rejected key or an out-of-credit 402.
 */
export function firstKeyForProvider(
  config: HandlerOptionConfig,
  provider: WireProvider,
): string | undefined {
  for (const entry of orderedEntries(config.keys, config.activeKeyId)) {
    if (!isEntryAttemptable(entry)) continue;
    if (resolveWireProvider(entry.provider, entry.value) === provider) {
      return entry.value;
    }
  }
  return undefined;
}

/** Models for one option: handler order first, then the option defaults. */
export function modelsForOption(
  option: HandlerOption,
  config: HandlerOptionConfig,
): string[] {
  const models: string[] = [];
  const seen = new Set<string>();
  for (const entry of orderedEntries(config.models, config.activeModelId)) {
    if (!isAttemptable(entry.status) || seen.has(entry.value)) continue;
    seen.add(entry.value);
    models.push(entry.value);
  }
  for (const value of OPTION_META[option].defaultModels) {
    if (seen.has(value)) continue;
    seen.add(value);
    models.push(value);
  }
  return models;
}
