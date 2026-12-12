import { getAuthUserId } from "@convex-dev/auth/server";
import { v } from "convex/values";
import {
  internalMutation,
  internalQuery,
  mutation,
  query,
  type MutationCtx,
  type QueryCtx,
} from "./_generated/server";
import type { Id } from "./_generated/dataModel";
import { findOwnerUser, isOwnerTag } from "./util";
import {
  apiHandlerConfigValidator,
  deploymentKeyReport,
  firstKeyForProvider,
  isHandlerOption,
  openRouterKeysForOption,
  modelsForOption,
  normalizeConfig,
  handlerStatusValidator,
} from "./aiHandlerConfig";
import {
  HANDLER_OPTIONS,
  OPTION_META,
  attemptableEntries,
  nextAttemptableId,
  parseKeyList,
  parseModelList,
  type ApiHandlerConfig,
  type HandlerEntryStatus,
  type HandlerKeyEntry,
  type HandlerOption,
} from "../lib/api-handler-meta";

/**
 * MASTER OWNER API HANDLER — one consolidated store for every AI credential in
 * The Archive.
 *
 * The five options (Henderson AI, Harrington AI, Archive AI, 404 Game and
 * System-Wide AI) live in a single `aiApiHandler` row. Each option carries an
 * arbitrarily long list of keys, a list of models and two rotation cursors, so
 * the owner can manage three keys or sixty from the same screen.
 *
 * Security model:
 *   - every read/write of `value` is Master-gated through `isOwnerTag` against
 *     the live session row, exactly like `masterApiKey.ts`;
 *   - `readHandlerConfigInternal` is an `internalQuery`, reachable only from
 *     server code (the SSE endpoint and the 404 Game endpoint), never a browser;
 *   - the public `gameStatus` query answers with booleans only.
 *
 * Legacy bridge: the first active System-Wide key and the first active Harrington
 * key are mirrored onto the owner's user row (`openrouterApiKey`,
 * `harringtonApiKey`), so older assistants that still read those fields keep
 * working without a second configuration step.
 */

const SCOPE = "global";

async function requireMasterOwner(ctx: MutationCtx): Promise<Id<"users">> {
  const userId = await getAuthUserId(ctx);
  if (!userId) throw new Error("You must be signed in to manage AI credentials.");
  const user = await ctx.db.get(userId);
  if (!user || !isOwnerTag(user.tag)) {
    throw new Error("Only the Dungeon Master can manage the API Handler.");
  }
  return userId;
}

async function masterQueryAllowed(ctx: QueryCtx): Promise<boolean> {
  const userId = await getAuthUserId(ctx);
  if (!userId) return false;
  const user = await ctx.db.get(userId);
  return !!user && isOwnerTag(user.tag);
}

function assertOption(value: string): HandlerOption {
  if (!isHandlerOption(value)) throw new Error("Unknown API Handler option.");
  return value;
}

async function readRow(ctx: { db: MutationCtx["db"] | QueryCtx["db"] }) {
  return await ctx.db
    .query("aiApiHandler")
    .withIndex("by_scope", (q) => q.eq("scope", SCOPE))
    .first();
}

async function loadConfig(ctx: {
  db: MutationCtx["db"] | QueryCtx["db"];
}): Promise<ApiHandlerConfig> {
  const row = await readRow(ctx);
  return normalizeConfig(row?.options);
}

function newId(prefix: string): string {
  return `${prefix}_${Date.now().toString(36)}${Math.random()
    .toString(36)
    .slice(2, 8)}`;
}

/**
 * Keep the legacy single-key fields in step with the consolidated handler.
 *
 * The streaming endpoint reads the handler directly, but `chat:send`, the
 * grammar fixer and older modules still resolve `users.openrouterApiKey` /
 * `users.harringtonApiKey`. Mirroring the first active key means one edit in the
 * new UI fixes every assistant, and clearing an option clears the mirror too.
 */
async function syncLegacyKeys(
  ctx: MutationCtx,
  config: ApiHandlerConfig,
): Promise<void> {
  const owner = await findOwnerUser(ctx.db);
  if (!owner) return;
  // Each legacy slot is provider-typed: mirroring a Gemini key into the
  // OpenRouter slot is what produced "OpenRouter rejected this key" / HTTP 402
  // even though the Google credential was perfectly valid.
  const systemKey = firstKeyForProvider(config.system, "openrouter");
  const harringtonKey = firstKeyForProvider(config.harrington, "google");
  await ctx.db.patch(owner._id, {
    openrouterApiKey: systemKey || undefined,
    harringtonApiKey: harringtonKey || undefined,
  });
}

async function saveConfig(
  ctx: MutationCtx,
  config: ApiHandlerConfig,
  userId: Id<"users">,
): Promise<void> {
  const row = await readRow(ctx);
  const now = Date.now();
  if (row) {
    await ctx.db.patch(row._id, {
      options: config,
      updatedAt: now,
      updatedBy: userId,
    });
  } else {
    await ctx.db.insert("aiApiHandler", {
      scope: SCOPE,
      options: config,
      updatedAt: now,
      updatedBy: userId,
    });
  }
  await syncLegacyKeys(ctx, config);
}

/** The Master's view of the consolidated handler. */
export const getHandler = query({
  args: {},
  handler: async (ctx) => {
    if (!(await masterQueryAllowed(ctx))) return null;
    const row = await readRow(ctx);
    return {
      options: normalizeConfig(row?.options),
      updatedAt: row?.updatedAt ?? null,
      deployment: deploymentKeyReport(),
      optionOrder: HANDLER_OPTIONS,
    };
  },
});

/**
 * Public, key-free status for the 404 page.
 *
 * The game uses it to decide whether a model request is worth attempting before
 * spending a round-trip. It answers with counts and a source label only — never
 * a key, a prefix or a hash of one.
 */
export const gameStatus = query({
  args: {},
  handler: async (ctx) => {
    const config = await loadConfig(ctx);
    const ownKeys = openRouterKeysForOption("game404", config.game404);
    const systemKeys = openRouterKeysForOption("system", config.system);
    const source: "handler" | "deployment" | "system" | "none" =
      ownKeys.length > 0
        ? "handler"
        : systemKeys.length > 0
          ? "system"
          : "none";
    // Report the model list of the option that would actually serve the move:
    // the game's own models while it has a key, otherwise System-Wide AI's own
    // models, which is the list the fallback runs on.
    return {
      configured: source !== "none",
      source,
      models:
        source === "system"
          ? modelsForOption("system", config.system).length
          : modelsForOption("game404", config.game404).length,
      handlerKeyCount: config.game404.keys.length,
    };
  },
});

/** Server-only read used by the SSE endpoint and the 404 Game endpoint. */
export const readHandlerConfigInternal = internalQuery({
  args: {},
  handler: async (ctx): Promise<ApiHandlerConfig> => {
    return await loadConfig(ctx);
  },
});

const optionArg = v.string();

/** Add one or many keys to an option (dedupes, so a double paste is harmless). */
export const addKeys = mutation({
  args: {
    option: optionArg,
    keys: v.array(v.string()),
    label: v.optional(v.string()),
    /** Explicit provider for this batch; absent means auto-detect. */
    provider: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const userId = await requireMasterOwner(ctx);
    const option = assertOption(args.option);
    const config = await loadConfig(ctx);
    const incoming = parseKeyList(args.keys.join("\n"));
    if (incoming.length === 0) {
      throw new Error("No valid API key found in that input.");
    }
    const provider = [
      "auto",
      "google",
      "openai",
      "anthropic",
      "deepseek",
      "openrouter",
    ].includes(args.provider ?? "")
      ? (args.provider as HandlerKeyEntry["provider"])
      : undefined;

    const current = config[option];
    const existing = new Set(current.keys.map((entry) => entry.value));
    const now = Date.now();
    const added = incoming
      .filter((value) => !existing.has(value))
      .map((value) => ({
        id: newId("key"),
        value,
        ...(args.label?.trim() ? { label: args.label.trim() } : {}),
        ...(provider && provider !== "auto" ? { provider } : {}),
        status: "active" as HandlerEntryStatus,
        addedAt: now,
        uses: 0,
        failures: 0,
      }));

    const keys = [...current.keys, ...added];
    config[option] = {
      ...current,
      keys,
      activeKeyId: current.activeKeyId ?? added[0]?.id ?? keys[0]?.id,
      updatedAt: now,
    };
    await saveConfig(ctx, config, userId);
    return {
      added: added.length,
      skipped: incoming.length - added.length,
      total: keys.length,
    };
  },
});

/** Remove one key from an option. */
export const removeKey = mutation({
  args: { option: optionArg, id: v.string() },
  handler: async (ctx, args) => {
    const userId = await requireMasterOwner(ctx);
    const option = assertOption(args.option);
    const config = await loadConfig(ctx);
    const current = config[option];
    const keys = current.keys.filter((entry) => entry.id !== args.id);
    if (keys.length === current.keys.length) {
      throw new Error("That key is no longer assigned to this option.");
    }
    config[option] = {
      ...current,
      keys,
      activeKeyId:
        current.activeKeyId === args.id
          ? attemptableEntries(keys, keys[0]?.id)[0]?.id ?? keys[0]?.id
          : current.activeKeyId,
      updatedAt: Date.now(),
    };
    await saveConfig(ctx, config, userId);
    return { success: true, total: keys.length };
  },
});

/** Remove every key from one option (models are untouched). */
export const clearKeys = mutation({
  args: { option: optionArg },
  handler: async (ctx, args) => {
    const userId = await requireMasterOwner(ctx);
    const option = assertOption(args.option);
    const config = await loadConfig(ctx);
    config[option] = {
      ...config[option],
      keys: [],
      activeKeyId: undefined,
      updatedAt: Date.now(),
    };
    await saveConfig(ctx, config, userId);
    return { success: true };
  },
});

/** Add one or many model slugs to an option. */
export const addModels = mutation({
  args: { option: optionArg, models: v.array(v.string()) },
  handler: async (ctx, args) => {
    const userId = await requireMasterOwner(ctx);
    const option = assertOption(args.option);
    const config = await loadConfig(ctx);
    const incoming = parseModelList(args.models.join("\n"));
    if (incoming.length === 0) {
      throw new Error("No valid model id found in that input.");
    }

    const current = config[option];
    const existing = new Set(current.models.map((entry) => entry.value));
    const now = Date.now();
    const added = incoming
      .filter((value) => !existing.has(value))
      .map((value) => ({
        id: newId("model"),
        value,
        status: "active" as HandlerEntryStatus,
        addedAt: now,
        uses: 0,
        failures: 0,
      }));

    const models = [...current.models, ...added];
    config[option] = {
      ...current,
      models,
      activeModelId: current.activeModelId ?? added[0]?.id ?? models[0]?.id,
      updatedAt: now,
    };
    await saveConfig(ctx, config, userId);
    return {
      added: added.length,
      skipped: incoming.length - added.length,
      total: models.length,
    };
  },
});

/** Remove one model from an option. */
export const removeModel = mutation({
  args: { option: optionArg, id: v.string() },
  handler: async (ctx, args) => {
    const userId = await requireMasterOwner(ctx);
    const option = assertOption(args.option);
    const config = await loadConfig(ctx);
    const current = config[option];
    const models = current.models.filter((entry) => entry.id !== args.id);
    if (models.length === current.models.length) {
      throw new Error("That model is no longer assigned to this option.");
    }
    config[option] = {
      ...current,
      models,
      activeModelId:
        current.activeModelId === args.id
          ? attemptableEntries(models, models[0]?.id)[0]?.id ?? models[0]?.id
          : current.activeModelId,
      updatedAt: Date.now(),
    };
    await saveConfig(ctx, config, userId);
    return { success: true, total: models.length };
  },
});

/** Restore an option's models to the shipped defaults. */
export const resetModels = mutation({
  args: { option: optionArg },
  handler: async (ctx, args) => {
    const userId = await requireMasterOwner(ctx);
    const option = assertOption(args.option);
    const config = await loadConfig(ctx);
    const now = Date.now();
    const models = OPTION_META[option].defaultModels.map((value, index) => ({
      id: `default-model-${option}-${index}`,
      value,
      status: "active" as HandlerEntryStatus,
      addedAt: now,
      uses: 0,
      failures: 0,
    }));
    config[option] = {
      ...config[option],
      models,
      activeModelId: models[0]?.id,
      updatedAt: now,
    };
    await saveConfig(ctx, config, userId);
    return { success: true, total: models.length };
  },
});

/** Move an option's rotation cursor (key and/or model). */
export const setActive = mutation({
  args: {
    option: optionArg,
    keyId: v.optional(v.string()),
    modelId: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const userId = await requireMasterOwner(ctx);
    const option = assertOption(args.option);
    const config = await loadConfig(ctx);
    const current = config[option];

    if (args.keyId !== undefined) {
      if (args.keyId && !current.keys.some((entry) => entry.id === args.keyId)) {
        throw new Error("That key is not assigned to this option.");
      }
    }
    if (args.modelId !== undefined) {
      if (
        args.modelId &&
        !current.models.some((entry) => entry.id === args.modelId)
      ) {
        throw new Error("That model is not assigned to this option.");
      }
    }

    config[option] = {
      ...current,
      ...(args.keyId !== undefined
        ? { activeKeyId: args.keyId || current.keys[0]?.id }
        : {}),
      ...(args.modelId !== undefined
        ? { activeModelId: args.modelId || current.models[0]?.id }
        : {}),
      updatedAt: Date.now(),
    };
    await saveConfig(ctx, config, userId);
    return { success: true };
  },
});

/**
 * Apply one lifecycle change to a key: pause, resume or revoke.
 *
 * Paused and revoked keys are filtered out of every rotation plan by
 * `keysForOption`, so this single write pauses the credential for all six AI
 * modules at once — no per-module setting exists to fall out of step.
 */
async function setKeyLifecycle(
  ctx: MutationCtx,
  option: HandlerOption,
  id: string,
  status: HandlerEntryStatus,
  /** Cooldown before a paused/revoked key auto-resumes. Omit for manual. */
  minutes?: number,
): Promise<{
  success: true;
  status: HandlerEntryStatus;
  pausedUntil?: number | null;
}> {
  const userId = await requireMasterOwner(ctx);
  const config = await loadConfig(ctx);
  const current = config[option];
  if (!current.keys.some((entry) => entry.id === id)) {
    throw new Error("That key is no longer assigned to this option.");
  }
  const parked = status === "paused" || status === "revoked";
  const pausedUntil =
    parked && typeof minutes === "number" && minutes > 0
      ? Date.now() + Math.min(minutes, 60 * 24 * 30) * 60_000
      : null;
  const keys = current.keys.map((entry) =>
    entry.id === id
      ? {
          ...entry,
          status,
          lastError: status === "active" ? undefined : entry.lastError,
          ...(parked
            ? pausedUntil
              ? { pausedUntil }
              : {}
            : { pausedUntil: undefined }),
        }
      : entry,
  );
  const activeKeyId =
    current.activeKeyId === id && status !== "active"
      ? attemptableEntries(keys, keys[0]?.id)[0]?.id
      : current.activeKeyId ??
        (status === "active" ? id : keys[0]?.id);

  config[option] = {
    ...current,
    keys,
    ...(activeKeyId ? { activeKeyId } : {}),
    updatedAt: Date.now(),
  };
  await saveConfig(ctx, config, userId);
  return { success: true, status, pausedUntil };
}

/**
 * Pause one key: skipped by every AI engine until resumed, or until the optional
 * `minutes` cooldown elapses — at which point it is attemptable again on its own,
 * with the record and its history fully intact. Nothing is deleted.
 */
export const pauseKey = mutation({
  args: { option: optionArg, id: v.string(), minutes: v.optional(v.number()) },
  handler: async (ctx, args) => {
    const option = assertOption(args.option);
    return await setKeyLifecycle(ctx, option, args.id, "paused", args.minutes);
  },
});

/** Resume a paused key and make it attemptable again. */
export const resumeKey = mutation({
  args: { option: optionArg, id: v.string() },
  handler: async (ctx, args) => {
    const option = assertOption(args.option);
    return await setKeyLifecycle(ctx, option, args.id, "active");
  },
});

/** Revoke a key: kept for audit, never attempted until an optional cooldown ends. */
export const revokeKey = mutation({
  args: { option: optionArg, id: v.string(), minutes: v.optional(v.number()) },
  handler: async (ctx, args) => {
    const option = assertOption(args.option);
    return await setKeyLifecycle(ctx, option, args.id, "revoked", args.minutes);
  },
});

/** Reactivate (or park) a key/model after a failure. */
export const setEntryStatus = mutation({
  args: {
    option: optionArg,
    id: v.string(),
    status: handlerStatusValidator,
  },
  handler: async (ctx, args) => {
    const userId = await requireMasterOwner(ctx);
    const option = assertOption(args.option);
    const config = await loadConfig(ctx);
    const current = config[option];
    const isKey = current.keys.some((entry) => entry.id === args.id);
    const isModel = current.models.some((entry) => entry.id === args.id);
    if (!isKey && !isModel) {
      throw new Error("That entry is not assigned to this option.");
    }
    config[option] = {
      ...current,
      keys: isKey
        ? current.keys.map((entry) =>
            entry.id === args.id
              ? { ...entry, status: args.status, lastError: undefined }
              : entry,
          )
        : current.keys,
      models: isModel
        ? current.models.map((entry) =>
            entry.id === args.id
              ? { ...entry, status: args.status, lastError: undefined }
              : entry,
          )
        : current.models,
      updatedAt: Date.now(),
    };
    if (isKey && args.status === "active" && !current.activeKeyId) {
      config[option].activeKeyId = args.id;
    }
    await saveConfig(ctx, config, userId);
    return { success: true };
  },
});

/**
 * Record one upstream attempt against a handler key/model.
 *
 * Called by the server after each request so rotation is automatic: an invalid
 * credential (401/403), a rate limit (429) or an empty account (402) is labelled
 * and the active cursor advances to the next usable key. The mutation is
 * internal, so a browser can never mark a key healthy to force spending on it.
 */
export const markKeyResult = internalMutation({
  args: {
    option: v.string(),
    keyId: v.optional(v.string()),
    modelId: v.optional(v.string()),
    ok: v.boolean(),
    status: v.optional(v.number()),
    error: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    if (!isHandlerOption(args.option)) return { success: false };
    const option = args.option;
    const row = await readRow(ctx);
    if (!row) return { success: false };
    const config = normalizeConfig(row.options);
    const current = config[option];
    const now = Date.now();

    const statusForFailure = (
      existing: HandlerEntryStatus,
      httpStatus?: number,
      isModel = false,
    ): HandlerEntryStatus => {
      if (args.ok) return "active";
      // 404 is a retired/unknown MODEL, not a bad credential. Marking the key
      // invalid here is why a valid Google key showed as invalid: one 404 on a
      // renamed Gemini slug retired the whole credential.
      if (httpStatus === 401 || httpStatus === 403) return "invalid";
      if (httpStatus === 404) return isModel ? "invalid" : existing;
      if (httpStatus === 429) return "rate_limited";
      if (httpStatus === 402) return "exhausted";
      return existing;
    };

    const updatedKeys = current.keys.map((entry) => {
      if (entry.id !== args.keyId) return entry;
      // A deliberate pause or revocation is never undone by traffic: only an
      // explicit resume (or a successful health probe) reactivates the key.
      const parked = entry.status === "paused" || entry.status === "revoked";
      return {
        ...entry,
        status: parked ? entry.status : statusForFailure(entry.status, args.status),
        lastUsedAt: now,
        lastError: args.ok ? undefined : args.error?.slice(0, 180),
        uses: entry.uses + (args.ok ? 1 : 0),
        failures: entry.failures + (args.ok ? 0 : 1),
      };
    });
    const updatedModels = current.models.map((entry) => {
      if (entry.id !== args.modelId) return entry;
      return {
        ...entry,
        status: statusForFailure(entry.status, args.status, true),
        lastUsedAt: now,
        lastError: args.ok ? undefined : args.error?.slice(0, 180),
        uses: entry.uses + (args.ok ? 1 : 0),
        failures: entry.failures + (args.ok ? 0 : 1),
      };
    });

    // Advance the key cursor past a key that just died. A successful call leaves
    // the cursor where it is, so sequential assistants stay on the working key.
    const rotate =
      !args.ok &&
      !!args.keyId &&
      (args.status === 401 ||
        args.status === 403 ||
        args.status === 402 ||
        args.status === 429);
    const nextKeyId = rotate
      ? nextAttemptableId(updatedKeys, args.keyId)
      : current.activeKeyId;

    config[option] = {
      ...current,
      keys: updatedKeys,
      models: updatedModels,
      ...(nextKeyId ? { activeKeyId: nextKeyId } : {}),
      updatedAt: now,
    };

    await ctx.db.patch(row._id, { options: config, updatedAt: now });
    return { success: true, activeKeyId: nextKeyId ?? null };
  },
});

/** Exposed for the schema module so the table shape has exactly one source. */
export const optionsValidator = apiHandlerConfigValidator;
