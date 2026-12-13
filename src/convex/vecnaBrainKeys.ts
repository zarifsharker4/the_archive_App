import { getAuthUserId } from "@convex-dev/auth/server";
import { ConvexError, v } from "convex/values";
import { action, internalMutation, internalQuery, mutation, query } from "./_generated/server";
import { internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { isOwnerTag } from "./util";

/** Order of detection: OpenAI first, then the rest, then a catch-all group. */
const DETECTION_ORDER: { id: string; label: string }[] = [
  { id: "openai", label: "OpenAI" },
  { id: "anthropic", label: "Anthropic" },
  { id: "gemini", label: "Google Gemini" },
  { id: "openrouter", label: "OpenRouter" },
  { id: "groq", label: "Groq" },
  { id: "deepseek", label: "DeepSeek" },
  { id: "together", label: "Together" },
  { id: "mistral", label: "Mistral" },
  { id: "xai", label: "xAI" },
  { id: "fireworks", label: "Fireworks" },
  { id: "cerebras", label: "Cerebras" },
];

type ProviderConfig = {
  id: string;
  label: string;
  /** Returns a list of model ids, or null if the key is rejected. */
  listModels: (key: string) => Promise<string[] | null>;
};

function bearerHeaders(key: string): Record<string, string> {
  return { Authorization: `Bearer ${key}` };
}

const PROVIDERS: Record<string, ProviderConfig> = {
  openai: {
    id: "openai",
    label: "OpenAI",
    listModels: async (key) => {
      const res = await fetch("https://api.openai.com/v1/models", {
        headers: bearerHeaders(key),
      });
      if (!res.ok) return null;
      const json = (await res.json()) as { data?: { id: string }[] };
      return (json.data ?? []).map((m) => m.id).filter(Boolean);
    },
  },
  anthropic: {
    id: "anthropic",
    label: "Anthropic",
    listModels: async (key) => {
      const res = await fetch("https://api.anthropic.com/v1/models", {
        headers: {
          "x-api-key": key,
          "anthropic-version": "2023-06-01",
        },
      });
      if (!res.ok) return null;
      const json = (await res.json()) as { data?: { id: string }[] };
      return (json.data ?? []).map((m) => m.id).filter(Boolean);
    },
  },
  gemini: {
    id: "gemini",
    label: "Google Gemini",
    listModels: async (key) => {
      const res = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models?key=${encodeURIComponent(key)}`,
      );
      if (!res.ok) return null;
      const json = (await res.json()) as { models?: { name: string }[] };
      return (json.models ?? [])
        .map((m) => m.name.replace(/^models\//, ""))
        .filter(Boolean);
    },
  },
  openrouter: {
    id: "openrouter",
    label: "OpenRouter",
    listModels: async (key) => {
      const res = await fetch("https://openrouter.ai/api/v1/models", {
        headers: bearerHeaders(key),
      });
      if (!res.ok) return null;
      const json = (await res.json()) as { data?: { id: string }[] };
      return (json.data ?? []).map((m) => m.id).filter(Boolean);
    },
  },
  groq: {
    id: "groq",
    label: "Groq",
    listModels: async (key) => {
      const res = await fetch("https://api.groq.com/openai/v1/models", {
        headers: bearerHeaders(key),
      });
      if (!res.ok) return null;
      const json = (await res.json()) as { data?: { id: string }[] };
      return (json.data ?? []).map((m) => m.id).filter(Boolean);
    },
  },
  deepseek: {
    id: "deepseek",
    label: "DeepSeek",
    listModels: async (key) => {
      const res = await fetch("https://api.deepseek.com/v1/models", {
        headers: bearerHeaders(key),
      });
      if (!res.ok) return null;
      const json = (await res.json()) as { data?: { id: string }[] };
      return (json.data ?? []).map((m) => m.id).filter(Boolean);
    },
  },
  together: {
    id: "together",
    label: "Together",
    listModels: async (key) => {
      const res = await fetch("https://api.together.xyz/v1/models", {
        headers: bearerHeaders(key),
      });
      if (!res.ok) return null;
      const json = (await res.json()) as { id?: string }[] | { data?: { id: string }[] };
      const list = Array.isArray(json) ? json : json.data ?? [];
      return list.map((m) => (m as { id: string }).id).filter(Boolean);
    },
  },
  mistral: {
    id: "mistral",
    label: "Mistral",
    listModels: async (key) => {
      const res = await fetch("https://api.mistral.ai/v1/models", {
        headers: bearerHeaders(key),
      });
      if (!res.ok) return null;
      const json = (await res.json()) as { data?: { id: string }[] };
      return (json.data ?? []).map((m) => m.id).filter(Boolean);
    },
  },
  xai: {
    id: "xai",
    label: "xAI",
    listModels: async (key) => {
      const res = await fetch("https://api.x.ai/v1/models", {
        headers: bearerHeaders(key),
      });
      if (!res.ok) return null;
      const json = (await res.json()) as { data?: { id: string }[] };
      return (json.data ?? []).map((m) => m.id).filter(Boolean);
    },
  },
  fireworks: {
    id: "fireworks",
    label: "Fireworks",
    listModels: async (key) => {
      const res = await fetch("https://api.fireworks.ai/inference/v1/models", {
        headers: bearerHeaders(key),
      });
      if (!res.ok) return null;
      const json = (await res.json()) as { data?: { id: string }[] };
      return (json.data ?? []).map((m) => m.id).filter(Boolean);
    },
  },
  cerebras: {
    id: "cerebras",
    label: "Cerebras",
    listModels: async (key) => {
      const res = await fetch("https://api.cerebras.ai/v1/models", {
        headers: bearerHeaders(key),
      });
      if (!res.ok) return null;
      const json = (await res.json()) as { data?: { id: string }[] };
      return (json.data ?? []).map((m) => m.id).filter(Boolean);
    },
  },
};

function pickDefaultModel(models: string[]): string {
  const prefer = (needle: string) =>
    models.find((m) => m.toLowerCase().includes(needle));
  for (const needle of ["mini", "haiku", "flash", "small", "8b", "7b", "instant"]) {
    const found = prefer(needle);
    if (found) return found;
  }
  return models[0] ?? "";
}

async function detectProvider(key: string): Promise<{
  provider: string;
  label: string;
  models: string[];
} | null> {
  for (const { id } of DETECTION_ORDER) {
    const cfg = PROVIDERS[id];
    if (!cfg) continue;
    try {
      const models = await cfg.listModels(key);
      if (models && models.length > 0) {
        return { provider: cfg.id, label: cfg.label, models };
      }
    } catch {
      // try next provider
    }
  }
  return null;
}

// ── Encryption at rest (AES-GCM, key derived from a server env var) ────────

async function secretKey(): Promise<CryptoKey> {
  const secret =
    process.env.VECNA_BRAIN_SECRET ??
    process.env.AUTH_SECRET ??
    "dev-only-insecure-vecna-brain-secret";
  const hash = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(secret),
  );
  return crypto.subtle.importKey("raw", hash, "AES-GCM", false, [
    "encrypt",
    "decrypt",
  ]);
}

async function seal(plaintext: string): Promise<string> {
  const key = await secretKey();
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv },
    key,
    new TextEncoder().encode(plaintext),
  );
  const out = new Uint8Array(iv.byteLength + ct.byteLength);
  out.set(iv, 0);
  out.set(new Uint8Array(ct), iv.byteLength);
  let binary = "";
  for (const byte of out) binary += String.fromCharCode(byte);
  return btoa(binary);
}

async function open(sealed: string): Promise<string> {
  const key = await secretKey();
  const raw = Uint8Array.from(atob(sealed), (c) => c.charCodeAt(0));
  const iv = raw.slice(0, 12);
  const ct = raw.slice(12);
  const pt = await crypto.subtle.decrypt({ name: "AES-GCM", iv }, key, ct);
  return new TextDecoder().decode(pt);
}

function maskKey(key: string): string {
  const k = key.trim();
  if (k.length <= 8) return "••••";
  return `${k.slice(0, 4)}…${k.slice(-4)}`;
}

// ── Owner gate ──────────────────────────────────────────────────────────────

async function ownerContext(ctx: any) {
  const userId = await getAuthUserId(ctx);
  if (!userId) return null;
  const user = await ctx.db.get(userId);
  if (!user || !isOwnerTag(user.tag)) return null;
  return { userId, user };
}

// ── Queries / mutations / actions ───────────────────────────────────────────

export const list = query({
  args: {},
  handler: async (ctx) => {
    const owner = await ownerContext(ctx);
    if (!owner) return { allowed: false as const, keys: [] as any[] };
    const rows = await ctx.db
      .query("vecnaBrainKeys")
      .withIndex("by_createdAt")
      .order("desc")
      .take(50);
    return {
      allowed: true as const,
      keys: rows.map((r: any) => ({
        id: r._id as unknown as string,
        provider: r.provider,
        model: r.model,
        models: r.models,
        maskedLabel: r.maskedLabel,
        status: r.status,
        failureReason: r.failureReason ?? null,
        lastUsedAt: r.lastUsedAt ?? null,
        createdAt: r.createdAt,
      })),
    };
  },
});

export const addKey = action({
  args: { key: v.string() },
  handler: async (ctx, { key }): Promise<any> => {
    const clean = key.trim();
    if (clean.length < 8) {
      throw new ConvexError("That does not look like a full API key.");
    }
    const detected = await detectProvider(clean);
    if (!detected) {
      throw new ConvexError(
        "No provider accepted this key. Tried OpenAI, Anthropic, Google Gemini, OpenRouter, Groq and the catch-all set.",
      );
    }
    const sealed = await seal(clean);
    const masked = maskKey(clean);
    const model = pickDefaultModel(detected.models);
    const id: any = await ctx.runMutation((internal as any).vecnaBrainKeys.insertKey, {
      provider: detected.provider,
      model,
      models: detected.models,
      maskedLabel: masked,
      sealedKey: sealed,
    });
    await ctx.runMutation((internal as any).vecnaBrainKeys.audit, {
      capability: "brainKey.add",
      who: "dungeon_master",
      result: "granted",
      detail: `${detected.label} · ${masked}`,
    });
    return {
      id,
      provider: detected.provider,
      label: detected.label,
      model,
      masked,
    };
  },
});

export const insertKey = internalMutation({
  args: {
    provider: v.string(),
    model: v.string(),
    models: v.array(v.string()),
    maskedLabel: v.string(),
    sealedKey: v.string(),
  },
  handler: async (ctx, args) => {
    const userId = await getAuthUserId(ctx);
    // action context has no user; store a tag. We rely on owner gate at call site.
    const ownerTag = "dungeon_master";
    const id = await ctx.db.insert("vecnaBrainKeys", {
      provider: args.provider,
      model: args.model,
      models: args.models,
      maskedLabel: args.maskedLabel,
      sealedKey: args.sealedKey,
      status: "untested",
      createdAt: Date.now(),
      createdByTag: ownerTag,
    });
    return id as unknown as string;
  },
});

export const removeKey = mutation({
  args: { id: v.id("vecnaBrainKeys") },
  handler: async (ctx, { id }) => {
    const owner = await ownerContext(ctx);
    if (!owner) {
      throw new ConvexError("Only the Dungeon Master can delete a key.");
    }
    const row = await ctx.db.get(id);
    if (!row) return { removed: false };
    await ctx.db.delete(id);
    await ctx.runMutation((internal as any).vecnaBrainKeys.audit, {
      capability: "brainKey.delete",
      who: owner.user.tag ?? "dungeon_master",
      result: "granted",
      detail: (row as any).maskedLabel,
    });
    return { removed: true };
  },
});

export const testKey = action({
  args: { id: v.id("vecnaBrainKeys") },
  handler: async (ctx, { id }) => {
    const row = (await ctx.runQuery((internal as any).vecnaBrainKeys.getKeyInternal, {
      id,
    })) as any;
    if (!row) throw new ConvexError("That key does not exist.");
    const key = await open(row.sealedKey);
    const cfg = PROVIDERS[row.provider];
    let ok = false;
    let reason = "";
    try {
      const models = cfg ? await cfg.listModels(key) : null;
      if (models && models.length > 0) {
        ok = true;
      } else {
        ok = false;
        reason = "The provider rejected this key.";
      }
    } catch (e) {
      ok = false;
      reason = e instanceof Error ? e.message.slice(0, 120) : "Network error.";
    }
    await ctx.runMutation((internal as any).vecnaBrainKeys.updateStatus, {
      id,
      status: ok ? "working" : "failed",
      failureReason: ok ? undefined : reason,
      lastUsedAt: Date.now(),
    });
    await ctx.runMutation((internal as any).vecnaBrainKeys.audit, {
      capability: "brainKey.test",
      who: "dungeon_master",
      result: ok ? "granted" : "denied",
      detail: row.maskedLabel,
    });
    return { ok, reason: ok ? null : reason };
  },
});

export const getKeyInternal = internalQuery({
  args: { id: v.id("vecnaBrainKeys") },
  handler: async (ctx, { id }) => {
    return await ctx.db.get(id);
  },
});

export const updateStatus = internalMutation({
  args: {
    id: v.id("vecnaBrainKeys"),
    status: v.union(
      v.literal("untested"),
      v.literal("working"),
      v.literal("failed"),
    ),
    failureReason: v.optional(v.string()),
    lastUsedAt: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    const patch: any = { status: args.status };
    if (args.failureReason !== undefined) patch.failureReason = args.failureReason;
    if (args.lastUsedAt !== undefined) patch.lastUsedAt = args.lastUsedAt;
    await ctx.db.patch(args.id, patch);
  },
});

/** Read all brain keys decrypted — for the linked phone only. */
export const readKeysForDevice = internalQuery({
  args: {},
  handler: async (ctx) => {
    const rows = await ctx.db
      .query("vecnaBrainKeys")
      .withIndex("by_createdAt")
      .order("desc")
      .take(50);
    const out: any[] = [];
    for (const r of rows) {
      try {
        const key = await open((r as any).sealedKey);
        out.push({
          id: (r as any)._id as unknown as string,
          provider: (r as any).provider,
          key,
          model: (r as any).model,
          models: (r as any).models,
          maskedLabel: (r as any).maskedLabel,
          status: (r as any).status,
          lastUsedAt: (r as any).lastUsedAt ?? null,
        });
      } catch {
        // skip undecryptable
      }
    }
    return out;
  },
});

export const audit = internalMutation({
  args: {
    capability: v.string(),
    who: v.string(),
    result: v.string(),
    detail: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    await ctx.db.insert("vecnaAudit", {
      capability: args.capability,
      who: args.who,
      result: args.result,
      detail: args.detail,
      createdAt: Date.now(),
    });
  },
});

export const auditList = query({
  args: {},
  handler: async (ctx) => {
    const owner = await ownerContext(ctx);
    if (!owner) return { allowed: false as const, entries: [] as any[] };
    const rows = await ctx.db
      .query("vecnaAudit")
      .withIndex("by_createdAt")
      .order("desc")
      .take(40);
    return {
      allowed: true as const,
      entries: rows.map((r: any) => ({
        capability: r.capability,
        who: r.who,
        result: r.result,
        detail: r.detail ?? null,
        createdAt: r.createdAt,
      })),
    };
  },
});
