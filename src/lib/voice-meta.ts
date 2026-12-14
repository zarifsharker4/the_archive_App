/**
 * ElevenLabs voice — shared metadata for the browser and the backend.
 *
 * Dependency-free on purpose: Master Controls (browser) and the voice tools
 * (browser) and Convex (`voiceControls.ts`) all read the same voice ids,
 * defaults and limits from here, so a default can never drift between the
 * panel that saves it and the code that speaks with it.
 *
 * No credential ever lives in this file. Keys are stored server-side only;
 * everything a browser receives is a masked hint like `sk_9b34…f509`.
 */

/** The three assistants that speak with ElevenLabs. */
/**
 * Voice scopes kept in the stored model.
 *
 * `morse` and `chess` remain only so existing saved settings still read back;
 * no page uses them and Master Controls does not list them (see
 * `VISIBLE_VOICE_ASSISTANTS`).
 */
export const VOICE_ASSISTANTS = ["vecna", "morse", "chess"] as const;

/** The scopes the app still offers. */
export const VISIBLE_VOICE_ASSISTANTS = ["vecna"] as const;
export type VoiceAssistant = (typeof VOICE_ASSISTANTS)[number];

/** A scope is the System-Wide configuration plus the three assistants. */
export type VoiceScope = "system" | VoiceAssistant;

export const VOICE_SCOPES: readonly VoiceScope[] = ["system", ...VOICE_ASSISTANTS];

export interface VoiceAssistantMeta {
  id: VoiceAssistant;
  label: string;
  /** Short description shown in Master Controls. */
  hint: string;
  /** Where this assistant speaks in the app. */
  surface: string;
  defaultVoiceId: string;
  /** Human name of the default ElevenLabs voice. */
  voiceName: string;
}

/**
 * Default voice ids are ElevenLabs *premade* voices, so they exist on every
 * account (free plan included) and need no cloning step to work.
 */
export const ASSISTANT_META: Record<VoiceAssistant, VoiceAssistantMeta> = {
  vecna: {
    id: "vecna",
    label: "Vecna",
    hint: "Reserved for Vecna. His voice is spoken on the phone; no in-app console uses this scope now.",
    surface: "Vecna Android app — no in-app page",
    defaultVoiceId: "JBFqnCBsd6RMkjVDRZzb",
    voiceName: "George — warm storyteller",
  },
  morse: {
    id: "morse",
    label: "Morse voice",
    hint: "Not used by any page.",
    surface: "none",
    defaultVoiceId: "Xb7hH8MSUJpSbSDYk0k2",
    voiceName: "Alice — clear educator",
  },
  chess: {
    id: "chess",
    label: "Chess voice",
    hint: "Not used by any page.",
    surface: "none",
    defaultVoiceId: "IKne3meq5aSn9XLyUdCD",
    voiceName: "Charlie — deep and confident",
  },
};

export const SYSTEM_VOICE_LABEL = "System-Wide Voice";

/** The single voice used by every assistant until one is overridden. */
export const SYSTEM_DEFAULT_VOICE_ID = ASSISTANT_META.vecna.defaultVoiceId;
export const SYSTEM_VOICE_NAME = ASSISTANT_META.vecna.voiceName;

/**
 * Models offered in the picker. `eleven_flash_v2_5` is the default: lowest
 * latency, which matters when a coach reply is spoken immediately after it is
 * generated. Every entry is verified to answer on the shipped account.
 */
export const ELEVENLABS_MODELS = [
  {
    id: "eleven_flash_v2_5",
    label: "Eleven Flash v2.5 · lowest latency",
  },
  {
    id: "eleven_turbo_v2_5",
    label: "Eleven Turbo v2.5 · fast, more expressive",
  },
  {
    id: "eleven_multilingual_v2",
    label: "Eleven Multilingual v2 · highest quality",
  },
] as const;

export const DEFAULT_VOICE_MODEL = "eleven_flash_v2_5";

export const DEFAULT_STABILITY = 0.45;
export const DEFAULT_SIMILARITY = 0.75;
export const DEFAULT_SPEED = 1;

/**
 * Hard cap on one spoken request. A spoken reply stays in short sentences,
 * so this only ever trims something unexpectedly long — and it keeps a single
 * click from spending a large slice of the monthly character allowance.
 */
export const VOICE_MAX_CHARS = 500;

export interface VoiceProfile {
  voiceId: string;
  modelId: string;
  stability: number;
  similarity: number;
  speed: number;
  enabled: boolean;
}

export interface VoiceOverride extends VoiceProfile {
  mode: "system" | "custom";
}

/** The values a scope starts with before the owner saves anything. */
export function defaultProfile(assistant?: VoiceAssistant): VoiceProfile {
  return {
    voiceId: assistant ? ASSISTANT_META[assistant].defaultVoiceId : SYSTEM_DEFAULT_VOICE_ID,
    modelId: DEFAULT_VOICE_MODEL,
    stability: DEFAULT_STABILITY,
    similarity: DEFAULT_SIMILARITY,
    speed: DEFAULT_SPEED,
    enabled: true,
  };
}

/**
 * Normalise a pasted ElevenLabs credential.
 *
 * ElevenLabs keys are `sk_` + 48 hex characters. Owners paste them from mail,
 * notes and dashboards, which is how a capitalised `Sk_` (or a `Bearer ` prefix
 * or stray whitespace) ends up in the field — all of which the API rejects with
 * 401. Repairing the casing here means a valid key is never reported as broken.
 */
export function normalizeElevenLabsKey(raw: string): string {
  let value = (raw ?? "").trim();
  if (
    (value.startsWith('"') && value.endsWith('"')) ||
    (value.startsWith("'") && value.endsWith("'"))
  ) {
    value = value.slice(1, -1);
  }
  value = value.replace(/^bearer\s+/i, "").replace(/\s+/g, "");
  // `Sk_` / `SK_` / `sK_` are all the same key to ElevenLabs; only `sk_` works.
  return value.replace(/^sk_/i, "sk_");
}

/** `sk_9b34…f509` — safe to render; never the whole credential. */
export function maskVoiceKey(raw: string | null | undefined): string {
  const value = normalizeElevenLabsKey(raw ?? "");
  if (!value) return "—";
  if (value.length <= 12) return `${value.slice(0, 3)}…${value.slice(-2)}`;
  return `${value.slice(0, 7)}…${value.slice(-4)}`;
}

/** True when a string looks like an ElevenLabs credential. */
export function looksLikeElevenLabsKey(raw: string): boolean {
  return /^sk_[0-9a-f]{20,}$/i.test(normalizeElevenLabsKey(raw));
}

/** Clamp a numeric voice setting into a safe, audible range. */
export function clampVoiceValue(value: unknown, min: number, max: number, fallback: number): number {
  const n = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, Math.round(n * 100) / 100));
}
