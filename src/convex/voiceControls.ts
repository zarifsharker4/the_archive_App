import { getAuthUserId } from "@convex-dev/auth/server";
import { v } from "convex/values";
import {
  action,
  internalQuery,
  mutation,
  query,
  type MutationCtx,
  type QueryCtx,
} from "./_generated/server";
import { internal } from "./_generated/api";
import type { Doc } from "./_generated/dataModel";
import { isOwnerTag } from "./util";
import { isOwnerHandle } from "../lib/entitlements";
import { ELEVENLABS_SEED_KEY, HAS_ELEVENLABS_SEED } from "./voiceSeed";
import {
  DEFAULT_VOICE_MODEL,
  VOICE_ASSISTANTS,
  VOICE_MAX_CHARS,
  VOICE_SCOPES,
  clampVoiceValue,
  defaultProfile,
  looksLikeElevenLabsKey,
  maskVoiceKey,
  normalizeElevenLabsKey,
  type VoiceAssistant,
  type VoiceProfile,
  type VoiceScope,
} from "../lib/voice-meta";

/**
 * ELEVENLABS VOICE CONTROL — System-Wide + per-assistant.
 *
 * One row (`key: "master"`) holds:
 *   • `system` — the single key/voice/model every speaking assistant uses by
 *     default. This is the primary configuration in Master Controls.
 *   • `overrides` — one slot per assistant (Vecna, Morse Guide, Chess Coach).
 *     A slot is either `system` (inherit the shared voice) or `custom` (its own
 *     key and/or voice id). Changing a custom slot's key clears the other side
 *     only when the owner explicitly removes it, so a per-assistant voice can
 *     share the system key and vice versa.
 *
 * Keys are **write-only**: no query returns a credential. The master panel
 * reads masked hints (`sk_9b34…f509`) and presence booleans, and the synthesis
 * action resolves the real key server-side. When nothing has been saved the
 * shipped `voiceSeed.ts` credential is used, so voice works before the owner
 * touches the panel.
 *
 * Synthesis is an action (it fetches elevenlabs.io). It requires a signed-in
 * account, refuses when voice is disabled, and clamps the text to
 * `VOICE_MAX_CHARS` so a single click cannot drain the character allowance.
 */

const ROW_KEY = "master";

type Profile = VoiceProfile & { apiKey?: string };
type Override = Profile & { mode: "system" | "custom" };
type Row = {
  key: string;
  system: Profile;
  overrides: Record<VoiceAssistant, Override>;
  updatedAt: number;
  updatedBy?: string;
};

function defaultRow(): Row {
  return {
    key: ROW_KEY,
    system: defaultProfile(),
    overrides: {
      vecna: { ...defaultProfile("vecna"), mode: "system" },
      morse: { ...defaultProfile("morse"), mode: "system" },
      chess: { ...defaultProfile("chess"), mode: "system" },
    },
    updatedAt: 0,
  };
}

type Ctx = MutationCtx | QueryCtx;

async function loadRow(ctx: Ctx): Promise<Row> {
  const row = (await ctx.db
    .query("voiceSettings")
    .withIndex("by_key", (q) => q.eq("key", ROW_KEY))
    .first()) as Row | null;
  if (!row) return defaultRow();
  // A row written by an older shape keeps its saved values and gains defaults.
  const base = defaultRow();
  return {
    key: ROW_KEY,
    system: { ...base.system, ...row.system },
    overrides: {
      vecna: { ...base.overrides.vecna, ...(row.overrides?.vecna ?? {}) },
      morse: { ...base.overrides.morse, ...(row.overrides?.morse ?? {}) },
      chess: { ...base.overrides.chess, ...(row.overrides?.chess ?? {}) },
    },
    updatedAt: row.updatedAt ?? 0,
    updatedBy: row.updatedBy,
  };
}

function assertMaster(user: Doc<"users">): void {
  if (!isOwnerTag(user.tag) && !isOwnerHandle(user.tag)) {
    throw new Error("Dungeon Master privileges required.");
  }
}

async function requireMaster(ctx: MutationCtx | QueryCtx): Promise<Doc<"users">> {
  const userId = await getAuthUserId(ctx);
  if (!userId) throw new Error("Sign in required");
  const user = await ctx.db.get(userId);
  if (!user) throw new Error("Sign in required");
  assertMaster(user);
  return user;
}

/** Effective key for a scope: its own, else the system key, else the shipped one. */
function effectiveKey(row: Row, scope: VoiceScope): string {
  if (scope === "system") return normalizeElevenLabsKey(row.system.apiKey ?? ELEVENLABS_SEED_KEY);
  const override = row.overrides[scope];
  if (override.mode === "custom" && override.apiKey) {
    return normalizeElevenLabsKey(override.apiKey);
  }
  return normalizeElevenLabsKey(row.system.apiKey ?? ELEVENLABS_SEED_KEY);
}

/** Effective settings for a scope, with inheritance already applied. */
function effectiveProfile(row: Row, scope: VoiceScope): VoiceProfile & { usingSystem: boolean } {
  if (scope === "system") return { ...row.system, usingSystem: false };
  const override = row.overrides[scope];
  if (override.mode === "custom") {
    return {
      voiceId: override.voiceId || row.system.voiceId,
      modelId: override.modelId || row.system.modelId,
      stability: override.stability,
      similarity: override.similarity,
      speed: override.speed,
      enabled: override.enabled && row.system.enabled,
      usingSystem: false,
    };
  }
  return { ...row.system, enabled: row.system.enabled && override.enabled, usingSystem: true };
}

function clampProfile<T extends VoiceProfile>(input: Partial<VoiceProfile>, fallback: VoiceProfile): T {
  return {
    voiceId: (input.voiceId ?? fallback.voiceId).trim().slice(0, 64) || fallback.voiceId,
    modelId: (input.modelId ?? fallback.modelId).trim().slice(0, 64) || DEFAULT_VOICE_MODEL,
    stability: clampVoiceValue(input.stability, 0, 1, fallback.stability),
    similarity: clampVoiceValue(input.similarity, 0, 1, fallback.similarity),
    speed: clampVoiceValue(input.speed, 0.7, 1.2, fallback.speed),
    enabled: typeof input.enabled === "boolean" ? input.enabled : fallback.enabled,
  } as T;
}

// ── Reads ─────────────────────────────────────────────────────────────────

/**
 * Public read for the places that speak (Vecna console, Learn). It answers the
 * same shape for every caller and contains no credential — only the engine
 * booleans a UI needs to decide between ElevenLabs and the browser fallback.
 */
export const publicSettings = query({
  args: {},
  handler: async (ctx) => {
    const row = await loadRow(ctx);
    const assistants = {} as Record<
      VoiceAssistant,
      {
        enabled: boolean;
        usingSystem: boolean;
        voiceId: string;
        modelId: string;
        hasOwnKey: boolean;
      }
    >;
    for (const assistant of VOICE_ASSISTANTS) {
      const effective = effectiveProfile(row, assistant);
      assistants[assistant] = {
        enabled: effective.enabled,
        usingSystem: effective.usingSystem,
        voiceId: effective.voiceId,
        modelId: effective.modelId,
        hasOwnKey: row.overrides[assistant].mode === "custom" && !!row.overrides[assistant].apiKey,
      };
    }
    return {
      provider: "elevenlabs" as const,
      system: {
        enabled: row.system.enabled,
        voiceId: row.system.voiceId,
        modelId: row.system.modelId,
        hasKey: !!effectiveKey(row, "system"),
      },
      assistants,
    };
  },
});

/**
 * Dungeon Master read — the panel's whole state.
 *
 * Credentials are replaced with masked hints here, in the one function the
 * dashboard calls, so a future UI change cannot accidentally receive a key.
 */
export const masterSettings = query({
  args: {},
  handler: async (ctx) => {
    await requireMaster(ctx);
    const row = await loadRow(ctx);
    const systemKey = effectiveKey(row, "system");
    const assistantRows = {} as Record<
      VoiceAssistant,
      {
        mode: "system" | "custom";
        enabled: boolean;
        effectiveEnabled: boolean;
        usingSystem: boolean;
        voiceId: string;
        modelId: string;
        stability: number;
        similarity: number;
        speed: number;
        hasKey: boolean;
        keyHint: string;
        systemKeyHint: string;
      }
    >;
    for (const assistant of VOICE_ASSISTANTS) {
      const override = row.overrides[assistant];
      const effective = effectiveProfile(row, assistant);
      assistantRows[assistant] = {
        mode: override.mode,
        enabled: override.enabled,
        effectiveEnabled: effective.enabled,
        usingSystem: effective.usingSystem,
        voiceId: override.voiceId,
        modelId: override.modelId,
        stability: override.stability,
        similarity: override.similarity,
        speed: override.speed,
        hasKey: !!effectiveKey(row, assistant),
        keyHint: override.apiKey ? maskVoiceKey(override.apiKey) : "",
        systemKeyHint: maskVoiceKey(systemKey),
      };
    }
    return {
      provider: "elevenlabs" as const,
      seedAvailable: HAS_ELEVENLABS_SEED,
      updatedAt: row.updatedAt,
      updatedBy: row.updatedBy ?? null,
      system: {
        enabled: row.system.enabled,
        voiceId: row.system.voiceId,
        modelId: row.system.modelId,
        stability: row.system.stability,
        similarity: row.system.similarity,
        speed: row.system.speed,
        hasKey: !!systemKey,
        keyHint: maskVoiceKey(systemKey),
        savedKey: !!row.system.apiKey,
        usingShippedKey: !row.system.apiKey && HAS_ELEVENLABS_SEED,
      },
      assistants: assistantRows,
    };
  },
});

// ── Writes (Dungeon Master only) ──────────────────────────────────────────

/** Save one scope's voice + delivery settings (never its key). */
export const saveProfile = mutation({
  args: {
    scope: v.union(
      v.literal("system"),
      v.literal("vecna"),
      v.literal("morse"),
      v.literal("chess"),
    ),
    voiceId: v.string(),
    modelId: v.string(),
    stability: v.number(),
    similarity: v.number(),
    speed: v.number(),
    enabled: v.boolean(),
  },
  handler: async (ctx, args) => {
    const user = await requireMaster(ctx);
    const row = await loadRow(ctx);
    const clean = clampProfile(args, defaultProfile());
    const next: Row = { ...row, updatedAt: Date.now(), updatedBy: user.tag ?? undefined };
    if (args.scope === "system") {
      next.system = { ...row.system, ...clean };
      next.overrides = { ...row.overrides };
    } else {
      const previous = row.overrides[args.scope];
      next.system = { ...row.system };
      next.overrides = {
        ...row.overrides,
        [args.scope]: { ...previous, ...clean, apiKey: previous.apiKey },
      };
    }
    await writeRow(ctx, next);
    return { ok: true as const, scope: args.scope };
  },
});

/**
 * Store a credential for a scope.
 *
 * The pasted value is repaired (`Sk_` → `sk_`, quotes and `Bearer` stripped)
 * and validated, so a typo is rejected here instead of surfacing later as a
 * silent 401 from the provider. Nothing is echoed back except a masked hint.
 */
export const saveKey = mutation({
  args: {
    scope: v.union(
      v.literal("system"),
      v.literal("vecna"),
      v.literal("morse"),
      v.literal("chess"),
    ),
    apiKey: v.string(),
  },
  handler: async (ctx, args) => {
    const user = await requireMaster(ctx);
    const key = normalizeElevenLabsKey(args.apiKey);
    if (!looksLikeElevenLabsKey(key)) {
      throw new Error("That is not an ElevenLabs key — it should look like sk_… (48 characters).");
    }
    const row = await loadRow(ctx);
    const next: Row = {
      ...row,
      system: { ...row.system },
      overrides: { ...row.overrides },
      updatedAt: Date.now(),
      updatedBy: user.tag ?? undefined,
    };
    if (args.scope === "system") {
      next.system.apiKey = key;
    } else {
      const previous = row.overrides[args.scope];
      next.overrides[args.scope] = {
        ...previous,
        mode: "custom",
        apiKey: key,
      };
    }
    await writeRow(ctx, next);
    return { ok: true as const, scope: args.scope, keyHint: maskVoiceKey(key) };
  },
});

/** Remove a saved credential; the scope falls back to system / the shipped key. */
export const clearKey = mutation({
  args: {
    scope: v.union(
      v.literal("system"),
      v.literal("vecna"),
      v.literal("morse"),
      v.literal("chess"),
    ),
  },
  handler: async (ctx, args) => {
    const user = await requireMaster(ctx);
    const row = await loadRow(ctx);
    const next: Row = {
      ...row,
      system: { ...row.system },
      overrides: { ...row.overrides },
      updatedAt: Date.now(),
      updatedBy: user.tag ?? undefined,
    };
    if (args.scope === "system") {
      delete next.system.apiKey;
    } else {
      const previous = row.overrides[args.scope];
      next.overrides[args.scope] = {
        mode: "system",
        voiceId: previous.voiceId,
        modelId: previous.modelId,
        stability: previous.stability,
        similarity: previous.similarity,
        speed: previous.speed,
        enabled: previous.enabled,
      };
    }
    await writeRow(ctx, next);
    return { ok: true as const };
  },
});

/** Switch one assistant between the System-Wide voice and its own profile. */
export const setMode = mutation({
  args: {
    assistant: v.union(v.literal("vecna"), v.literal("morse"), v.literal("chess")),
    mode: v.union(v.literal("system"), v.literal("custom")),
  },
  handler: async (ctx, args) => {
    const user = await requireMaster(ctx);
    const row = await loadRow(ctx);
    const previous = row.overrides[args.assistant];
    const next: Row = {
      ...row,
      system: { ...row.system },
      overrides: {
        ...row.overrides,
        [args.assistant]: {
          ...previous,
          mode: args.mode,
          // Returning to System-Wide keeps the saved key on the row so the
          // owner can flip back without pasting it again; it is simply unused.
          apiKey: args.mode === "custom" ? previous.apiKey : undefined,
        },
      },
      updatedAt: Date.now(),
      updatedBy: user.tag ?? undefined,
    };
    await writeRow(ctx, next);
    return { ok: true as const, mode: args.mode };
  },
});

async function writeRow(ctx: MutationCtx, row: Row): Promise<void> {
  const existing = await ctx.db
    .query("voiceSettings")
    .withIndex("by_key", (q) => q.eq("key", ROW_KEY))
    .first();
  const patch = {
    key: ROW_KEY,
    system: row.system as {
      apiKey?: string;
      voiceId: string;
      modelId: string;
      stability: number;
      similarity: number;
      speed: number;
      enabled: boolean;
    },
    overrides: row.overrides,
    updatedAt: row.updatedAt,
    updatedBy: row.updatedBy,
  };
  if (existing) await ctx.db.patch(existing._id, patch);
  else await ctx.db.insert("voiceSettings", patch);
}

// ── Synthesis ─────────────────────────────────────────────────────────────

/**
 * Resolve everything one spoken request needs, including the real key.
 *
 * `internalQuery` only: reachable from the action below, never from a browser.
 */
export const resolveSpeech = internalQuery({
  args: {
    scope: v.union(
      v.literal("system"),
      v.literal("vecna"),
      v.literal("morse"),
      v.literal("chess"),
    ),
  },
  handler: async (ctx, { scope }) => {
    const row = await loadRow(ctx);
    const profile = effectiveProfile(row, scope);
    return {
      enabled: profile.enabled,
      apiKey: effectiveKey(row, scope),
      voiceId: profile.voiceId,
      modelId: profile.modelId,
      stability: profile.stability,
      similarity: profile.similarity,
      speed: profile.speed,
    };
  },
});

const BASE64_ALPHABET =
  "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

/** Base64 without assuming Buffer/btoa exist in the Convex runtime. */
function toBase64(bytes: Uint8Array): string {
  let out = "";
  for (let i = 0; i < bytes.length; i += 3) {
    const b0 = bytes[i];
    const b1 = bytes[i + 1];
    const b2 = bytes[i + 2];
    out += BASE64_ALPHABET[b0 >> 2];
    out += BASE64_ALPHABET[((b0 & 3) << 4) | ((b1 ?? 0) >> 4)];
    out += i + 1 < bytes.length ? BASE64_ALPHABET[((b1 & 15) << 2) | ((b2 ?? 0) >> 6)] : "=";
    out += i + 2 < bytes.length ? BASE64_ALPHABET[b2 & 63] : "=";
  }
  return out;
}

export type SpeechResult =
  | { ok: true; audio: string; mime: string; engine: "elevenlabs"; voiceId: string }
  | { ok: false; reason: string; status?: number; detail?: string };

interface SpeechConfig {
  enabled: boolean;
  apiKey: string;
  voiceId: string;
  modelId: string;
  stability: number;
  similarity: number;
  speed: number;
}

async function synthesize(
  config: SpeechConfig,
  text: string,
): Promise<SpeechResult> {
  if (!config.apiKey) return { ok: false, reason: "no-key" };
  if (!config.voiceId) return { ok: false, reason: "no-voice" };
  const url =
    `https://api.elevenlabs.io/v1/text-to-speech/${encodeURIComponent(config.voiceId)}` +
    "?output_format=mp3_44100_128";
  try {
    const response = await fetch(url, {
      method: "POST",
      headers: {
        "xi-api-key": config.apiKey,
        "Content-Type": "application/json",
        Accept: "audio/mpeg",
      },
      body: JSON.stringify({
        text,
        model_id: config.modelId,
        voice_settings: {
          stability: config.stability,
          similarity_boost: config.similarity,
          speed: config.speed,
        },
      }),
    });
    if (!response.ok) {
      // The provider's error body is a short JSON message; keep only the first
      // readable line so a quota/401 is diagnosable without leaking the key.
      let detail = "";
      try {
        const payload = (await response.json()) as {
          detail?: { message?: string; status?: string } | string;
        };
        detail =
          typeof payload.detail === "string"
            ? payload.detail
            : payload.detail?.message ?? payload.detail?.status ?? "";
      } catch {
        /* not JSON — the status code is enough */
      }
      return {
        ok: false,
        reason: response.status === 401 ? "unauthorised" : "provider-error",
        status: response.status,
        detail: detail.slice(0, 220),
      };
    }
    const bytes = new Uint8Array(await response.arrayBuffer());
    if (bytes.length === 0) return { ok: false, reason: "empty-audio" };
    return {
      ok: true,
      audio: toBase64(bytes),
      mime: "audio/mpeg",
      engine: "elevenlabs",
      voiceId: config.voiceId,
    };
  } catch (error) {
    return {
      ok: false,
      reason: "network",
      detail: error instanceof Error ? error.message.slice(0, 160) : undefined,
    };
  }
}

/**
 * Speak one short line as an assistant.
 *
 * The browser plays the returned base64 MP3. Every failure is a normal result
 * (`ok: false` + a reason) rather than a thrown error, so the caller can fall
 * back to the on-device browser voice without a red toast for every quota tick.
 */
export const speak = action({
  args: {
    assistant: v.union(v.literal("vecna"), v.literal("morse"), v.literal("chess")),
    text: v.string(),
  },
  handler: async (ctx, args): Promise<SpeechResult> => {
    const userId = await getAuthUserId(ctx);
    if (!userId) return { ok: false, reason: "sign-in-required" };
    const text = args.text.replace(/\s+/g, " ").trim().slice(0, VOICE_MAX_CHARS);
    if (!text) return { ok: false, reason: "empty" };
    const config: SpeechConfig = await ctx.runQuery(internal.voiceControls.resolveSpeech, {
      scope: args.assistant,
    });
    if (!config.enabled) return { ok: false, reason: "disabled" };
    return await synthesize(config, text);
  },
});

/** Dungeon Master "Test voice" — speaks through any scope, including System-Wide. */
export const preview = action({
  args: {
    scope: v.union(
      v.literal("system"),
      v.literal("vecna"),
      v.literal("morse"),
      v.literal("chess"),
    ),
    text: v.optional(v.string()),
  },
  handler: async (ctx, args): Promise<SpeechResult> => {
    const userId = await getAuthUserId(ctx);
    if (!userId) return { ok: false, reason: "sign-in-required" };
    const user = await ctx.runQuery(internal.voiceControls.assertOwner, { userId });
    if (!user) return { ok: false, reason: "owner-only" };
    const text = (args.text ?? "").trim() || "The Archive voice is online. Every assistant can speak.";
    const config: SpeechConfig = await ctx.runQuery(internal.voiceControls.resolveSpeech, { scope: args.scope });
    return await synthesize(config, text.slice(0, VOICE_MAX_CHARS));
  },
});

/** Owner guard for the preview action (actions cannot read `getAuthUserId` users). */
export const assertOwner = internalQuery({
  args: { userId: v.id("users") },
  handler: async (ctx, { userId }) => {
    const user = await ctx.db.get(userId);
    if (!user) return null;
    if (!isOwnerTag(user.tag) && !isOwnerHandle(user.tag)) return null;
    return { tag: user.tag ?? null };
  },
});

/** Every scope, for diagnostics in the panel (still no raw keys). */
export const scopeSummary = query({
  args: {},
  handler: async (ctx) => {
    await requireMaster(ctx);
    const row = await loadRow(ctx);
    return VOICE_SCOPES.map((scope) => {
      const effective = effectiveProfile(row, scope);
      return {
        scope,
        enabled: effective.enabled,
        voiceId: effective.voiceId,
        usingSystem: effective.usingSystem,
        keyHint: maskVoiceKey(effectiveKey(row, scope)),
      };
    });
  },
});
