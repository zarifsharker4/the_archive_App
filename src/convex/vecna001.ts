import { getAuthUserId } from "@convex-dev/auth/server";
import { v } from "convex/values";
import { api, internal } from "./_generated/api";
import {
  action,
  internalQuery,
  mutation,
  query,
  type MutationCtx,
  type QueryCtx,
} from "./_generated/server";
import { isOwnerTag } from "./util";
import {
  VECNA001_DEFAULT_API_KEY,
  VECNA001_SCOPES,
  VECNA001_TEST_KEYS,
  VECNA001_TEST_TRANSPORT,
  emptyVecna001Permissions,
  normalizeVecna001Permissions,
  resolveVecna001TestKeys,
  type Vecna001Scope,
} from "../vecna001/config";
import {
  runSimulatedToolTest,
  type Vecna001TestResult,
} from "../vecna001/capabilities";
import { findVecna001Tool } from "../vecna001/tools";
import { askVecna001Pool } from "../vecna001/client";

/**
 * Vecna001 — the Master Controls test bench backend.
 *
 * The remodeled OpenUltron is isolated: no user flow mounts it. This file gives
 * the Dungeon Master three things only:
 *
 *   1. The APInex key control (clear / restore), unchanged.
 *   2. A managed OpenRouter test key pool with automatic fallback between the
 *      configured keys, plus disable / remove / restore.
 *   3. Explicit per-scope permission grants and a runner that refuses to run a
 *      capability without its grant.
 *
 * Every function is Master-gated. Key values never leave the server: queries
 * return masked hints, and only the runner reads a value, inside an action.
 */

const ROW_KEY = "vecna001";

function mask(value: string): string {
  if (value.length <= 12) return "••••••";
  return `${value.slice(0, 6)}…${value.slice(-4)}`;
}

async function requireMasterOwner(ctx: MutationCtx) {
  const userId = await getAuthUserId(ctx);
  if (!userId) throw new Error("You must be signed in.");
  const user = await ctx.db.get(userId);
  if (!user || !isOwnerTag(user.tag)) {
    throw new Error("Only the Dungeon Master can manage the Vecna001 test bench.");
  }
  return userId;
}

async function readRow(ctx: { db: MutationCtx["db"] | QueryCtx["db"] }) {
  return await ctx.db
    .query("vecna001Settings")
    .withIndex("by_key", (q) => q.eq("key", ROW_KEY))
    .first();
}

/** One key as the `vecna001Settings.testKeys` row stores it. */
type ManagedKey = {
  id: string;
  label: string;
  value: string;
  enabled: boolean;
  addedAt: number;
};

/** Add the key with `id` to `list` when it is missing. */
function mergeSeedKey(
  list: readonly ManagedKey[],
  seed: (typeof VECNA001_TEST_KEYS)[number],
  now: number,
): ManagedKey[] {
  if (list.some((entry) => entry.id === seed.id)) return [...list];
  return [
    ...list,
    {
      id: seed.id,
      label: seed.label,
      value: seed.value,
      enabled: seed.enabled,
      addedAt: now,
    },
  ];
}

/** Masked state of the APInex key. Master only; null for everyone else. */
export const getSettings = query({
  args: {},
  handler: async (ctx) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) return null;
    const user = await ctx.db.get(userId);
    if (!user || !isOwnerTag(user.tag)) return null;
    const row = await readRow(ctx);
    const cleared = row?.keyCleared ?? false;
    const active = row?.apiKey ?? (cleared ? null : VECNA001_DEFAULT_API_KEY);
    return {
      parked: true as const,
      provider: "APInex",
      baseUrl: "https://api.apinex.bond/v1",
      keyCleared: cleared,
      keySet: Boolean(active),
      hint: active ? mask(active) : null,
    };
  },
});

/**
 * Everything the test bench renders: masked key pool, grants and transport.
 *
 * Master only; null for everyone else, so a non-owner never learns that the
 * bench exists.
 */
export const getTestBench = query({
  args: {},
  handler: async (ctx) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) return null;
    const user = await ctx.db.get(userId);
    if (!user || !isOwnerTag(user.tag)) return null;

    const row = await readRow(ctx);
    const stored = row?.testKeys;
    // `undefined` = no managed list yet (show the shipped pair). An empty array
    // = the owner removed every key on purpose (show an empty pool).
    const displayKeys = (stored ?? VECNA001_TEST_KEYS).map((key) => ({
      id: key.id,
      label: key.label,
      value: key.value,
      enabled: key.enabled,
    }));
    const permissions = normalizeVecna001Permissions(row?.permissions);
    const source = stored === undefined ? ("shipped" as const) : ("managed" as const);

    return {
      parked: true as const,
      testBenchOnly: true as const,
      moduleName: "Vecna001",
      provider: VECNA001_TEST_TRANSPORT.label,
      baseUrl: VECNA001_TEST_TRANSPORT.baseUrl,
      model: VECNA001_TEST_TRANSPORT.model,
      fallbackModel: VECNA001_TEST_TRANSPORT.fallbackModel,
      keyPool: {
        source,
        total: displayKeys.length,
        enabled: displayKeys.filter((key) => key.enabled).length,
        keys: displayKeys.map((key) => ({
          id: key.id,
          label: key.label,
          hint: mask(key.value),
          enabled: key.enabled,
        })),
      },
      permissions,
      grantedCount: VECNA001_SCOPES.filter((scope) => permissions[scope]).length,
    };
  },
});

/**
 * Raw test keys, for the runner only.
 *
 * Internal on purpose: an action needs the value to set the Authorization
 * header, and a public query must never return it.
 */
export const testKeyValues = internalQuery({
  args: {},
  handler: async (ctx) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) throw new Error("You must be signed in.");
    const user = await ctx.db.get(userId);
    if (!user || !isOwnerTag(user.tag)) {
      throw new Error("Only the Dungeon Master can read the test key pool.");
    }
    const row = await readRow(ctx);
    return resolveVecna001TestKeys(row?.testKeys ?? undefined);
  },
});

/** Grant or revoke one scope. The next test follows immediately. */
export const setPermission = mutation({
  args: { scope: v.string(), granted: v.boolean() },
  handler: async (ctx, { scope, granted }) => {
    const userId = await requireMasterOwner(ctx);
    if (!VECNA001_SCOPES.includes(scope as Vecna001Scope)) {
      throw new Error(`Unknown permission scope: ${scope}`);
    }
    const row = await readRow(ctx);
    const current = normalizeVecna001Permissions(row?.permissions);
    const next = { ...current, [scope as Vecna001Scope]: granted };
    const now = Date.now();
    if (row) {
      await ctx.db.patch(row._id, {
        permissions: next,
        updatedAt: now,
        updatedBy: userId,
      });
    } else {
      await ctx.db.insert("vecna001Settings", {
        key: ROW_KEY,
        keyCleared: false,
        permissions: next,
        updatedAt: now,
        updatedBy: userId,
      });
    }
    return { permissions: next };
  },
});

/** Revoke every scope in one click. */
export const revokeAllPermissions = mutation({
  args: {},
  handler: async (ctx) => {
    const userId = await requireMasterOwner(ctx);
    const row = await readRow(ctx);
    const permissions = emptyVecna001Permissions();
    const now = Date.now();
    if (row) {
      await ctx.db.patch(row._id, {
        permissions,
        updatedAt: now,
        updatedBy: userId,
      });
    } else {
      await ctx.db.insert("vecna001Settings", {
        key: ROW_KEY,
        keyCleared: false,
        permissions,
        updatedAt: now,
        updatedBy: userId,
      });
    }
    return { permissions };
  },
});

/** Load the two shipped OpenRouter keys into the managed pool. */
export const seedTestKeys = mutation({
  args: {},
  handler: async (ctx) => {
    const userId = await requireMasterOwner(ctx);
    const row = await readRow(ctx);
    const now = Date.now();
    let list: ManagedKey[] = row?.testKeys ? [...row.testKeys] : [];
    for (const seed of VECNA001_TEST_KEYS) {
      list = mergeSeedKey(list, seed, now);
    }
    if (row) {
      await ctx.db.patch(row._id, {
        testKeys: list,
        updatedAt: now,
        updatedBy: userId,
      });
    } else {
      await ctx.db.insert("vecna001Settings", {
        key: ROW_KEY,
        keyCleared: false,
        testKeys: list,
        updatedAt: now,
        updatedBy: userId,
      });
    }
    return { total: list.length, added: list.length - (row?.testKeys?.length ?? 0) };
  },
});

/** Replace the managed pool with exactly the two shipped keys. */
export const restoreTestKeys = mutation({
  args: {},
  handler: async (ctx) => {
    const userId = await requireMasterOwner(ctx);
    const row = await readRow(ctx);
    const now = Date.now();
    const list: ManagedKey[] = VECNA001_TEST_KEYS.map((seed) => ({
      id: seed.id,
      label: seed.label,
      value: seed.value,
      enabled: seed.enabled,
      addedAt: now,
    }));
    if (row) {
      await ctx.db.patch(row._id, {
        testKeys: list,
        updatedAt: now,
        updatedBy: userId,
      });
    } else {
      await ctx.db.insert("vecna001Settings", {
        key: ROW_KEY,
        keyCleared: false,
        testKeys: list,
        updatedAt: now,
        updatedBy: userId,
      });
    }
    return { total: list.length, restored: true };
  },
});

/**
 * Return the managed key row, materialising the shipped pair when the row is
 * missing or has no managed list yet.
 *
 * The bench shows the shipped pair before anything is saved. A first toggle or
 * removal must therefore create the managed list first, otherwise it would
 * fail with "not in the pool" against keys the owner can plainly see.
 */
async function ensureKeyRow(
  ctx: MutationCtx,
  row: Awaited<ReturnType<typeof readRow>>,
  userId: string,
) {
  const now = Date.now();
  if (row?.testKeys) return { id: row._id, list: [...row.testKeys] };
  const list: ManagedKey[] = VECNA001_TEST_KEYS.map((seed) => ({
    id: seed.id,
    label: seed.label,
    value: seed.value,
    enabled: seed.enabled,
    addedAt: now,
  }));
  if (row) {
    await ctx.db.patch(row._id, {
      testKeys: list,
      updatedAt: now,
      updatedBy: userId,
    });
    return { id: row._id, list };
  }
  const id = await ctx.db.insert("vecna001Settings", {
    key: ROW_KEY,
    keyCleared: false,
    testKeys: list,
    updatedAt: now,
    updatedBy: userId,
  });
  return { id, list };
}

/** Enable or disable one pooled key without deleting it. */
export const setTestKeyEnabled = mutation({
  args: { id: v.string(), enabled: v.boolean() },
  handler: async (ctx, { id, enabled }) => {
    const userId = await requireMasterOwner(ctx);
    const row = await readRow(ctx);
    const managed = await ensureKeyRow(ctx, row, userId);
    if (!managed.list.some((key) => key.id === id)) {
      throw new Error("That test key is not in the pool.");
    }
    const list = managed.list.map((key) =>
      key.id === id ? { ...key, enabled } : key,
    );
    await ctx.db.patch(managed.id, {
      testKeys: list,
      updatedAt: Date.now(),
      updatedBy: userId,
    });
    return { total: list.length };
  },
});

/** Delete one key from the pool. Restore brings the shipped pair back. */
export const removeTestKey = mutation({
  args: { id: v.string() },
  handler: async (ctx, { id }) => {
    const userId = await requireMasterOwner(ctx);
    const row = await readRow(ctx);
    const managed = await ensureKeyRow(ctx, row, userId);
    if (!managed.list.some((key) => key.id === id)) {
      throw new Error("That test key is not in the pool.");
    }
    const list = managed.list.filter((key) => key.id !== id);
    await ctx.db.patch(managed.id, {
      testKeys: list,
      updatedAt: Date.now(),
      updatedBy: userId,
    });
    return { total: list.length };
  },
});

/**
 * Run one capability.
 *
 * The permission check happens here, on the server, against the stored grants,
 * so a forged client cannot skip it. A missing grant returns a `blocked` result
 * and runs nothing. `llm` is the only tool that makes a real network call; every
 * other tool returns a labelled simulated result.
 */
export const runTest = action({
  args: { toolId: v.string(), input: v.optional(v.string()) },
  handler: async (ctx, { toolId, input }): Promise<Vecna001TestResult> => {
    const bench = await ctx.runQuery(api.vecna001.getTestBench, {});
    if (!bench) {
      throw new Error("Only the Dungeon Master can run the Vecna001 test bench.");
    }
    const tool = findVecna001Tool(toolId);
    if (!tool) {
      throw new Error(`Unknown capability: ${toolId}`);
    }
    const startedAt = Date.now();
    if (bench.permissions[tool.scope] !== true) {
      return {
        tool: tool.id,
        label: tool.label,
        scope: tool.scope,
        status: "blocked",
        mode: "simulated",
        startedAt,
        durationMs: 0,
        message: `Permission required: grant ${tool.scope} to test this capability. Nothing ran.`,
        output: {
          blocked: true,
          reason: "permission-required",
          scope: tool.scope,
          tool: tool.id,
        },
      };
    }

    if (!tool.live) {
      return runSimulatedToolTest(tool.id, input ?? tool.input, bench.permissions);
    }

    const keys = await ctx.runQuery(internal.vecna001.testKeyValues, {});
    try {
      const result = await askVecna001Pool(keys, input?.trim() || tool.input);
      return {
        tool: tool.id,
        label: tool.label,
        scope: tool.scope,
        status: "ok",
        mode: "live",
        startedAt,
        durationMs: Date.now() - startedAt,
        message: `${tool.label} answered live through ${result.keyLabel}.`,
        keyLabel: result.keyLabel,
        attempts: result.attempts,
        output: {
          text: result.reply.text,
          model: result.reply.model,
          provider: result.reply.provider,
          simulated: false,
        },
      };
    } catch (error) {
      return {
        tool: tool.id,
        label: tool.label,
        scope: tool.scope,
        status: "error",
        mode: "live",
        startedAt,
        durationMs: Date.now() - startedAt,
        message:
          error instanceof Error ? error.message : "The live call failed.",
        output: { error: error instanceof Error ? error.message : "failed" },
      };
    }
  },
});

/** Clear the parked assistant's APInex key. The module then has no credential. */
export const clearKey = mutation({
  args: {},
  handler: async (ctx) => {
    const userId = await requireMasterOwner(ctx);
    const row = await readRow(ctx);
    const now = Date.now();
    if (row) {
      await ctx.db.patch(row._id, {
        apiKey: undefined,
        keyCleared: true,
        updatedAt: now,
        updatedBy: userId,
      });
    } else {
      await ctx.db.insert("vecna001Settings", {
        key: ROW_KEY,
        keyCleared: true,
        updatedAt: now,
        updatedBy: userId,
      });
    }
    return { cleared: true };
  },
});

/** Restore the shipped default key after it was cleared. */
export const restoreKey = mutation({
  args: {},
  handler: async (ctx) => {
    const userId = await requireMasterOwner(ctx);
    const row = await readRow(ctx);
    const now = Date.now();
    if (row) {
      await ctx.db.patch(row._id, {
        apiKey: undefined,
        keyCleared: false,
        updatedAt: now,
        updatedBy: userId,
      });
    } else {
      await ctx.db.insert("vecna001Settings", {
        key: ROW_KEY,
        keyCleared: false,
        updatedAt: now,
        updatedBy: userId,
      });
    }
    return { restored: true };
  },
});
