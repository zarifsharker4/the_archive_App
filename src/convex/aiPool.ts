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
import { findOwnerUser, isOwnerTag } from "./util";
import { firstKeyForProvider, normalizeConfig } from "./aiHandlerConfig";
import { resolveWireProvider } from "./aiTransport";

/** The wire provider an entry will be sent to (explicit choice, else format). */
function resolveProvider(entry: { provider?: string; value: string }) {
  return resolveWireProvider(entry.provider, entry.value);
}
import {
  attemptableEntries,
  defaultHandlerConfig,
  type ApiHandlerConfig,
  type HandlerEntryStatus,
} from "../lib/api-handler-meta";
import {
  POOL_SEED_VERSION,
  PRELOADED_OPENROUTER_KEYS,
} from "./openrouterPoolSeed";
import {
  GEMINI_POOL_SEED_VERSION,
  PRELOADED_GEMINI_KEYS,
} from "./geminiPoolSeed";

/**
 * SYSTEM-WIDE OPENROUTER API KEY POOL.
 *
 * The pool itself is the `system` option of the Master Owner API Handler, so
 * there is exactly one place to add, pause, resume, revoke or delete a key.
 * This module adds the two things that pool needs on top of the handler:
 *
 *   • **Seeding.** The twenty-seven shipped keys are merged in once, on the
 *     first request that needs an AI credential. The merge is versioned
 *     (`aiApiHandler.seedVersion`), so a key the owner deleted stays deleted —
 *     a version bump can add a new batch without resurrecting old removals.
 *   • **Health + rotation helpers.** `recordProbe` writes the result of an
 *     explicit "Test" click, and `applyPoolAction` is the internal, allow-listed
 *     path Vecna uses for pause/resume/revoke.
 *
 * Nothing here ever returns a key to a browser: `poolSummary` reports counts,
 * and `readKeyForProbeInternal` is an `internalQuery` reachable only from a
 * server action.
 */

const SCOPE = "global";

type DbCtx = { db: MutationCtx["db"] | QueryCtx["db"] };

async function readRow(ctx: DbCtx) {
  return await ctx.db
    .query("aiApiHandler")
    .withIndex("by_scope", (q) => q.eq("scope", SCOPE))
    .first();
}

/**
 * Both seed batches are versioned separately, so the stored row only needs the
 * sum: bumping either file re-runs one merge that adds exactly the missing
 * entries and nothing else.
 */
const EFFECTIVE_SEED_VERSION = POOL_SEED_VERSION + GEMINI_POOL_SEED_VERSION;

/**
 * The shipped Google / Gemini credentials, as handler entries.
 *
 * `provider: "google"` is explicit: an `AQ.`/`AIza…` key is detected as Google
 * anyway, but pinning it here means no code path can ever POST it to an
 * OpenAI-compatible endpoint.
 */
function geminiEntries(now: number) {
  return PRELOADED_GEMINI_KEYS.map((value) => ({
    id: newKeyId(),
    value,
    label: "preloaded gemini pool",
    provider: "google" as const,
    status: "active" as HandlerEntryStatus,
    addedAt: now,
    uses: 0,
    failures: 0,
  }));
}

/** Append the Gemini keys that are missing from one option (value-deduped). */
function mergeGeminiKeys(
  option: ApiHandlerConfig["system"],
  now: number,
): { option: ApiHandlerConfig["system"]; added: number } {
  const present = new Set(option.keys.map((entry) => entry.value));
  const added = geminiEntries(now).filter((entry) => !present.has(entry.value));
  if (added.length === 0) return { option, added: 0 };
  return {
    option: {
      ...option,
      keys: [...option.keys, ...added],
      activeKeyId: option.activeKeyId ?? added[0]?.id,
      updatedAt: now,
    },
    added: added.length,
  };
}

function newKeyId(): string {
  return `key_${Date.now().toString(36)}${Math.random()
    .toString(36)
    .slice(2, 8)}`;
}

/**
 * Mirror the first usable System-Wide key onto the owner row.
 *
 * Older modules (`chat:send`, the master-key reader) still resolve
 * `users.openrouterApiKey`. Keeping that field in step means one edit in the
 * pool fixes every assistant, with no second configuration step.
 */
async function mirrorLegacyKey(
  ctx: MutationCtx,
  config: ApiHandlerConfig,
): Promise<void> {
  const owner = await findOwnerUser(ctx.db);
  if (!owner) return;
  // Only a real OpenRouter credential may land in the OpenRouter slot: a Google
  // key mirrored here is sent to openrouter.ai by every OpenRouter-only module.
  const systemKey = firstKeyForProvider(config.system, "openrouter");
  await ctx.db.patch(owner._id, { openrouterApiKey: systemKey || undefined });
}

/**
 * Merge the shipped keys into `system.keys`, once per seed version.
 *
 * Returns how many keys were actually added, which is what the Master UI shows
 * after the "Seed default pool" button. A no-op when the stored row is already
 * at (or beyond) the current version.
 */
async function seedPoolInto(ctx: MutationCtx): Promise<{
  added: number;
  total: number;
  version: number;
  seededNow: boolean;
}> {
  const now = Date.now();
  const row = await readRow(ctx);

  if (!row) {
    const config = defaultHandlerConfig(now);
    const keys = PRELOADED_OPENROUTER_KEYS.map((value) => ({
      id: newKeyId(),
      value,
      label: "preloaded pool",
      status: "active" as HandlerEntryStatus,
      addedAt: now,
      uses: 0,
      failures: 0,
    }));
    const gemini = geminiEntries(now);
    config.system = {
      ...config.system,
      keys: [...keys, ...gemini],
      activeKeyId: keys[0]?.id,
      updatedAt: now,
    };
    // Harrington AI runs on Google Gemini, so the same batch seeds its own
    // option too: the multimodal builder never waits for a manual key paste.
    config.harrington = {
      ...config.harrington,
      keys: gemini,
      activeKeyId: gemini[0]?.id,
      updatedAt: now,
    };
    await ctx.db.insert("aiApiHandler", {
      scope: SCOPE,
      options: config,
      updatedAt: now,
      seedVersion: EFFECTIVE_SEED_VERSION,
    });
    await mirrorLegacyKey(ctx, config);
    return {
      added: keys.length + gemini.length,
      total: config.system.keys.length,
      version: EFFECTIVE_SEED_VERSION,
      seededNow: true,
    };
  }

  const config = normalizeConfig(row.options);
  const storedVersion = row.seedVersion ?? 0;
  if (storedVersion >= EFFECTIVE_SEED_VERSION) {
    return {
      added: 0,
      total: config.system.keys.length,
      version: storedVersion,
      seededNow: false,
    };
  }

  const present = new Set(config.system.keys.map((entry) => entry.value));
  const added = PRELOADED_OPENROUTER_KEYS.filter((value) => !present.has(value)).map(
    (value) => ({
      id: newKeyId(),
      value,
      label: "preloaded pool",
      status: "active" as HandlerEntryStatus,
      addedAt: now,
      uses: 0,
      failures: 0,
    }),
  );

  if (added.length > 0) {
    config.system = {
      ...config.system,
      keys: [...config.system.keys, ...added],
      activeKeyId: config.system.activeKeyId ?? added[0]?.id,
      updatedAt: now,
    };
  }

  // Gemini batch: merged into System-Wide AI (the universal fallback every
  // assistant can borrow) and into Harrington's own option.
  const systemGemini = mergeGeminiKeys(config.system, now);
  const harringtonGemini = mergeGeminiKeys(config.harrington, now);
  config.system = systemGemini.option;
  config.harrington = harringtonGemini.option;

  await ctx.db.patch(row._id, {
    options: config,
    updatedAt: now,
    seedVersion: EFFECTIVE_SEED_VERSION,
  });
  await mirrorLegacyKey(ctx, config);

  const totalAdded = added.length + systemGemini.added + harringtonGemini.added;
  return {
    added: totalAdded,
    total: config.system.keys.length,
    version: EFFECTIVE_SEED_VERSION,
    seededNow: totalAdded > 0,
  };
}

/**
 * Server-only seeding, called by every AI entry point before it reads keys.
 *
 * Internal on purpose: a member's browser must not be able to trigger writes to
 * the owner's credential pool.
 */
export const ensureSeeded = internalMutation({
  args: {},
  handler: async (ctx) => await seedPoolInto(ctx),
});

/**
 * Master-gated seeding, for the "Load the 27 default keys" control in
 * Master Controls → API Handler. It only adds keys that are missing, so pressing
 * it never duplicates a credential or overrides a pause.
 */
export const seedPool = mutation({
  args: {},
  handler: async (ctx) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) throw new Error("Sign in to manage the API pool.");
    const user = await ctx.db.get(userId);
    if (!user || !isOwnerTag(user.tag)) {
      throw new Error("Only the Dungeon Master can manage the API pool.");
    }
    return await seedPoolInto(ctx);
  },
});

/** Master-only counts for the pool header. No key value is ever returned. */
export const poolSummary = query({
  args: {},
  handler: async (ctx) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) return null;
    const user = await ctx.db.get(userId);
    if (!user || !isOwnerTag(user.tag)) return null;

    const row = await readRow(ctx);
    const config = normalizeConfig(row?.options);
    const counts = {
      active: 0,
      paused: 0,
      revoked: 0,
      rate_limited: 0,
      invalid: 0,
      exhausted: 0,
    };
    for (const entry of config.system.keys) counts[entry.status] += 1;

    return {
      ...counts,
      total: config.system.keys.length,
      seedVersion: row?.seedVersion ?? 0,
      targetSeedVersion: EFFECTIVE_SEED_VERSION,
      geminiKeys: config.system.keys.filter(
        (entry) => resolveProvider(entry) === "google",
      ).length,
      seededKeys: PRELOADED_OPENROUTER_KEYS.length,
      updatedAt: row?.updatedAt ?? null,
    };
  },
});

/** Server-only read of one key, for the health probe action. */
export const readKeyForProbeInternal = internalQuery({
  args: { option: v.string(), id: v.string() },
  handler: async (ctx, { option, id }) => {
    const row = await readRow(ctx);
    if (!row) return null;
    const config = normalizeConfig(row.options) as unknown as Record<
      string,
      {
        keys: Array<{
          id: string;
          value: string;
          label?: string;
          provider?: string;
        }>;
      }
    >;
    const bucket = config[option];
    const entry = bucket?.keys.find((key) => key.id === id);
    if (!entry) return null;
    // The owner-assigned provider travels with the key so the health probe
    // tests it against the provider it is actually routed to.
    return {
      value: entry.value,
      label: entry.label ?? null,
      provider: entry.provider ?? null,
    };
  },
});

/**
 * Record the result of an explicit health test.
 *
 * A successful probe reactivates a rate-limited or invalid key, but it must not
 * silently un-pause or un-revoke one: those are deliberate owner decisions, and
 * a healthy credential being parked is not a bug.
 */
export const recordProbe = internalMutation({
  args: {
    option: v.string(),
    id: v.string(),
    ok: v.boolean(),
    status: v.optional(v.number()),
    error: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const row = await readRow(ctx);
    if (!row) return { success: false };
    const config = normalizeConfig(row.options) as unknown as Record<
      string,
      {
        keys: Array<{
          id: string;
          status: HandlerEntryStatus;
          lastError?: string;
          lastUsedAt?: number;
        }>;
      }
    >;
    const bucket = config[args.option];
    const entry = bucket?.keys.find((key) => key.id === args.id);
    if (!bucket || !entry) return { success: false };

    const parked = entry.status === "paused" || entry.status === "revoked";
    let next: HandlerEntryStatus = entry.status;
    if (args.ok) {
      next = parked ? entry.status : "active";
    } else if (args.status === 401 || args.status === 403) {
      next = "invalid";
    } else if (args.status === 404) {
      // A 404 from a probe route is a routing/model detail, never proof that
      // the credential itself is bad — keep the key usable.
      next = entry.status;
    } else if (args.status === 429) {
      next = "rate_limited";
    } else if (args.status === 402) {
      next = "exhausted";
    }

    entry.status = next;
    entry.lastUsedAt = Date.now();
    entry.lastError = args.ok ? undefined : args.error?.slice(0, 180);

    await ctx.db.patch(row._id, {
      options: config as unknown as ApiHandlerConfig,
      updatedAt: Date.now(),
    });
    return { success: true, status: next };
  },
});

type PoolAction = "pause" | "resume" | "revoke" | "delete";

interface MutablePoolConfig {
  [option: string]: {
    keys: Array<{
      id: string;
      value: string;
      status: HandlerEntryStatus;
      label?: string;
    }>;
    activeKeyId?: string;
  };
}

/**
 * Apply one lifecycle change to a pool key.
 *
 * Exported as a plain helper so both the public Master mutation below and
 * Vecna's action executor can use exactly one implementation — the guardrail's
 * "pause a key" cannot drift from the Master UI's.
 */
export async function applyPoolLifecycle(
  ctx: MutationCtx,
  option: string,
  keyId: string,
  action: PoolAction,
): Promise<{ success: boolean; message: string }> {
  const row = await readRow(ctx);
  if (!row) return { success: false, message: "The API pool is empty." };
  const config = normalizeConfig(row.options) as unknown as MutablePoolConfig;
  const bucket = config[option];
  if (!bucket) return { success: false, message: "Unknown pool option." };
  const entry = bucket.keys.find((key) => key.id === keyId);
  if (!entry) {
    return { success: false, message: "That key is no longer in the pool." };
  }

  const label = entry.label
    ? `${entry.label} (****${entry.value.slice(-4)})`
    : `****${entry.value.slice(-4)}`;

  if (action === "delete") {
    bucket.keys = bucket.keys.filter((key) => key.id !== keyId);
    if (bucket.activeKeyId === keyId) {
      bucket.activeKeyId = attemptableEntries(bucket.keys)[0]?.id;
    }
    await ctx.db.patch(row._id, {
      options: config as unknown as ApiHandlerConfig,
      updatedAt: Date.now(),
    });
    await mirrorLegacyKey(ctx, config as unknown as ApiHandlerConfig);
    return { success: true, message: `Deleted ${label} from ${option}.` };
  }

  entry.status =
    action === "pause" ? "paused" : action === "resume" ? "active" : "revoked";

  if (bucket.activeKeyId === keyId && entry.status !== "active") {
    bucket.activeKeyId = attemptableEntries(bucket.keys)[0]?.id;
  }
  if (!bucket.activeKeyId && entry.status === "active") {
    bucket.activeKeyId = keyId;
  }

  await ctx.db.patch(row._id, {
    options: config as unknown as ApiHandlerConfig,
    updatedAt: Date.now(),
  });
  await mirrorLegacyKey(ctx, config as unknown as ApiHandlerConfig);

  const verb = action === "pause" ? "Paused" : action === "resume" ? "Resumed" : "Revoked";
  return { success: true, message: `${verb} ${label} in ${option}.` };
}

/**
 * Pause or revoke every key currently in one status (for example every
 * rate-limited key). Returns how many keys changed.
 */
export async function applyPoolBulk(
  ctx: MutationCtx,
  option: string,
  from: HandlerEntryStatus,
  to: "paused" | "revoked",
): Promise<{ changed: number; message: string }> {
  const row = await readRow(ctx);
  if (!row) return { changed: 0, message: "The API pool is empty." };
  const config = normalizeConfig(row.options) as unknown as MutablePoolConfig;
  const bucket = config[option];
  if (!bucket) return { changed: 0, message: "Unknown pool option." };

  let changed = 0;
  for (const entry of bucket.keys) {
    if (entry.status !== from) continue;
    entry.status = to;
    changed += 1;
  }
  if (changed === 0) {
    return {
      changed,
      message: `No ${from.replace("_", "-")} keys in ${option}.`,
    };
  }

  // Whatever changed, the rotation cursor must not point at a key that is no
  // longer attemptable — pausing every active key must not leave the cursor on
  // a paused one.
  if (bucket.activeKeyId) {
    const active = bucket.keys.find((key) => key.id === bucket.activeKeyId);
    if (active && active.status !== "active") {
      bucket.activeKeyId = attemptableEntries(bucket.keys)[0]?.id;
    }
  }

  await ctx.db.patch(row._id, {
    options: config as unknown as ApiHandlerConfig,
    updatedAt: Date.now(),
  });
  await mirrorLegacyKey(ctx, config as unknown as ApiHandlerConfig);
  return {
    changed,
    message: `${to === "paused" ? "Paused" : "Revoked"} ${changed} ${from.replace("_", "-")} key${changed === 1 ? "" : "s"} in ${option}.`,
  };
}

/** Pool counts, key-free. Shared by the summary query and Vecna's report. */
export async function poolCounts(
  ctx: { db: MutationCtx["db"] | QueryCtx["db"] },
): Promise<{
  total: number;
  active: number;
  paused: number;
  revoked: number;
  rateLimited: number;
  invalid: number;
  exhausted: number;
}> {
  const row = await readRow(ctx);
  const config = normalizeConfig(row?.options);
  const counts = {
    total: config.system.keys.length,
    active: 0,
    paused: 0,
    revoked: 0,
    rateLimited: 0,
    invalid: 0,
    exhausted: 0,
  };
  for (const entry of config.system.keys) {
    if (entry.status === "active") counts.active += 1;
    else if (entry.status === "paused") counts.paused += 1;
    else if (entry.status === "revoked") counts.revoked += 1;
    else if (entry.status === "rate_limited") counts.rateLimited += 1;
    else if (entry.status === "invalid") counts.invalid += 1;
    else if (entry.status === "exhausted") counts.exhausted += 1;
  }
  return counts;
}

/**
 * Internal, allow-listed pool mutation used by Vecna.
 *
 * The Master UI calls the public `aiApiHandler` mutations directly; Vecna goes
 * through this one so its action vocabulary is a closed set of four verbs and
 * nothing else can reach a credential.
 */
export const applyPoolAction = internalMutation({
  args: {
    option: v.string(),
    keyId: v.string(),
    action: v.union(
      v.literal("pause"),
      v.literal("resume"),
      v.literal("revoke"),
      v.literal("delete"),
    ),
  },
  handler: async (ctx, args) =>
    await applyPoolLifecycle(ctx, args.option, args.keyId, args.action),
});
