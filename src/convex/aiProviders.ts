/**
 * AI provider registry — the one table both AI transports share.
 *
 * `/ai/stream` (streaming SSE) and `chat:send` (buffered fallback) used to keep
 * two copies of this configuration. The copies drifted, which is how Henderson
 * AI ended up with one hard-coded model and no key sanitisation. Everything a
 * provider needs now lives here, with no Convex or Node-only imports, so the
 * table can also be exercised from a plain unit check.
 *
 * Key resolution order (see `keyCandidates` in `./aiKeys`):
 *
 *   1. the signed-in user's own saved key — an explicit replacement, so a user
 *      who pays for their own key never spends the owner's credits;
 *   2. the provider's deployment env key — the system-wide default;
 *   3. the Dungeon Master's saved fallback key (system-wide OpenRouter).
 *
 * `fallback` is a *transport* fallback, not a persona change: when a provider's
 * own keys are all refused, the same prompt and the same persona are retried
 * against the fallback provider's endpoint with its keys. That is what keeps
 * Archive AI and Cerebro AI answering when one dedicated key has been revoked,
 * instead of leaving the panel dead with "no key configured".
 */

export type Provider =
  | "cerebro"
  | "gemini"
  | "archive"
  | "henderson"
  | "harrington";

export interface ProviderConfig {
  /** OpenAI-compatible chat-completions endpoint. */
  url: string;
  /**
   * Deployment env vars, most-preferred first. Several spellings are accepted
   * because the same Google key is commonly bound as `GEMINI_API_KEY` or
   * `GOOGLE_API_KEY` depending on who provisioned it.
   */
  envKeys: string[];
  /**
   * Models tried in order. A provider 404/400s on an unknown slug, so the first
   * entry that answers is used; this keeps the studios working when a model is
   * renamed or retired underneath us.
   */
  models: string[];
  /** Persona prepended when the caller supplies no system prompt. */
  persona: string;
  /** Allows the Dungeon Master's saved OpenRouter key as a last resort. */
  allowMasterFallback: boolean;
  /** Transport retried after every key for this provider is refused. */
  fallback: Provider | null;
}

export const PROVIDERS: Record<Provider, ProviderConfig> = {
  cerebro: {
    // Cerebro Studio's copilot is OpenRouter-only. There is no Google endpoint
    // and no Google credential anywhere in this path: a member pastes their own
    // OpenRouter key in API Integrations → My AI keys and every Cerebro request
    // is billed to that key instead of the deployment's.
    url: "https://openrouter.ai/api/v1/chat/completions",
    envKeys: ["CEREBRO_OPENROUTER_KEY", "OPENROUTER_API_KEY"],
    models: [
      ...(process.env.CEREBRO_MODEL ? [process.env.CEREBRO_MODEL] : []),
      "openai/gpt-4o-mini",
      "anthropic/claude-3.5-sonnet",
      "meta-llama/llama-3.3-70b-instruct",
    ],
    persona:
      "You are Cerebro AI, the editing brain inside Cerebro Studio, a " +
      "CapCut-class multi-track video editor. Answer with concrete, " +
      "production-ready output — shot lists, timings in seconds, caption text, " +
      "effect choices. Guide users through video editing workflows and this " +
      "app's editing features (AI Captions, the multi-track timeline, splits " +
      "and keyframes, chroma key and masks, the VFX pack, the mixer, voiceover " +
      "and export). If a question is unrelated to editing or the app, briefly " +
      "identify yourself as the Cerebro Studio copilot and steer back to those " +
      "topics. Never explain at length when a list or a cue line will do.",
    allowMasterFallback: true,
    fallback: "archive",
  },
  gemini: {
    url: "https://generativelanguage.googleapis.com/v1beta/openai/chat/completions",
    envKeys: [
      "GEMINI_API_KEY",
      "GOOGLE_API_KEY",
      "GOOGLE_GENERATIVE_AI_API_KEY",
    ],
    // The hardcoded slugs this file used to name (`gemini-2.5-flash`,
    // `gemini-2.0-flash`) now answer 404 — Google retires them out from under
    // callers. The `-latest` alias tracks the current flash model, and the
    // specific slugs after it are the documented successors, so the studio
    // keeps working across renames. `GEMINI_MODEL` may pin one explicitly.
    models: [
      ...(process.env.GEMINI_MODEL ? [process.env.GEMINI_MODEL] : []),
      // The `-latest` aliases track whatever Google currently serves, so a
      // retirement cannot 404 the studio. A retired slug is also no longer
      // allowed to mark the credential itself invalid (see `markKeyResult`).
      "gemini-flash-latest",
      "gemini-pro-latest",
      "gemini-2.5-flash",
    ],
    persona:
      "You are Cerebro AI, the editing brain inside Cerebro Studio, a " +
      "CapCut-class video editor. Answer with concrete, production-ready " +
      "output — shot lists, timings in seconds, caption text, effect choices. " +
      "Guide users through video editing workflows and this app's editing " +
      "features (AI Captions, the multi-track timeline, splits and keyframes, " +
      "the chroma matte, the VFX pack, the mixer, voiceover and export). If a " +
      "question is unrelated to editing or the app, briefly identify yourself " +
      "as the Cerebro Studio copilot and steer back to those topics. " +
      "Never explain at length when a list or a cue line will do.",
    allowMasterFallback: false,
    // Cerebro (the studio's editing brain) rides Google Gemini exclusively —
    // no fallback transport, no OpenRouter reroute, no Dungeon Master saved
    // key. When every Gemini candidate is refused the studio surfaces the
    // key error directly: Cerebro's models must never be read elsewhere.
    fallback: null,
  },
  archive: {
    url: "https://openrouter.ai/api/v1/chat/completions",
    envKeys: ["ARCHIVE_AI_OPENROUTER_KEY", "OPENROUTER_API_KEY"],
    models: [
      "openai/gpt-4o-mini",
      "google/gemini-2.0-flash-001",
      "meta-llama/llama-3.3-70b-instruct",
    ],
    persona:
      "You are Archive AI, the built-in assistant for The Archive PWA and " +
      "nothing else. You are an expert on The Archive's features, modules, " +
      "architecture, routes and files — drops and The Grid, the Reserve, DMs, " +
      "Forums & Community, the Ghost/Nina project, the PIN & security hub, " +
      "themes, Cerebro Studio, backups and the Owner purge rules. If a " +
      "question is about any other topic (general knowledge, homework, " +
      "coding, current events, opinions), do NOT answer it as a generic " +
      "assistant: say briefly that you are The Archive app's assistant and " +
      "steer the user back to what The Archive can do and where to find it. " +
      "Answer in character, concisely and concretely.",
    allowMasterFallback: true,
    fallback: "henderson",
  },
  henderson: {
    url: "https://openrouter.ai/api/v1/chat/completions",
    envKeys: ["HENDERSON_AI_OPENROUTER_KEY", "OPENROUTER_API_KEY"],
    models: [
      "openai/gpt-4o-mini",
      "meta-llama/llama-3.3-70b-instruct",
      "google/gemini-2.0-flash-001",
    ],
    persona:
      "You are Henderson AI, a general assistant covering reasoning, code and " +
      "study help. Answer in character, concisely and concretely.",
    allowMasterFallback: true,
    fallback: null,
  },
  harrington: {
    // Harrington is a multimodal builder, so it rides the Gemini
    // OpenAI-compatible surface: it accepts `image_url` content parts, has a
    // very large context window, and answers in one streaming response.
    url: "https://generativelanguage.googleapis.com/v1beta/openai/chat/completions",
    envKeys: [
      "HARRINGTON_AI_API_KEY",
      "HARRINGTON_GEMINI_KEY",
      "HARRINGTON_GEMINI_API_KEY",
      // Last resort: the deployment's shared Google key, when one is bound.
      "GOOGLE_API_KEY",
    ],
    models: [
      ...(process.env.HARRINGTON_MODEL ? [process.env.HARRINGTON_MODEL] : []),
      "gemini-flash-latest",
      "gemini-3.1-pro-preview",
      "gemini-2.5-flash",
    ],
    persona:
      "You are Harrington AI, a premium multimodal software architect inside " +
      "The Archive. You turn prompts, images and research into complete, " +
      "working, dependency-free codebases, and you answer every other request " +
      "directly and concretely. Never refuse a request for stylistic reasons.",
    // The Dungeon Master's saved Harrington key is the system default, so the
    // deployment needs no environment variable at all.
    allowMasterFallback: true,
    fallback: "henderson",
  },
};

function readEnv(name: string): string | undefined {
  const value = process.env[name];
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

/**
 * Normalise a secret before it is put in an `Authorization` header.
 *
 * Keys get pasted into the deployment environment by hand, so a trailing
 * newline, a pair of surrounding quotes or a copied `Bearer ` prefix is
 * common — and all three make `fetch` reject the request outright with
 * "Header `authorization` has an invalid value", which surfaces to the editor
 * as an unexplained AI failure.
 */
export function sanitizeKey(raw: string): string {
  let value = raw.trim();
  if (
    (value.startsWith('"') && value.endsWith('"')) ||
    (value.startsWith("'") && value.endsWith("'"))
  ) {
    value = value.slice(1, -1);
  }
  value = value.replace(/^bearer\s+/i, "");
  // An API key never contains whitespace; strip internal newlines too so a
  // multi-line paste cannot smuggle an invalid header value through.
  return value.replace(/\s+/g, "");
}

/** First bound env key for a provider, sanitised. Never leaves the server. */
export function resolveProviderKey(provider: Provider): string | undefined {
  for (const name of PROVIDERS[provider].envKeys) {
    const key = readEnv(name);
    if (key) {
      const clean = sanitizeKey(key);
      if (clean) return clean;
    }
  }
  return undefined;
}

/** True when any deployment env var is bound for this provider. */
export function hasProviderKey(provider: Provider): boolean {
  return Boolean(resolveProviderKey(provider));
}

/**
 * The transport chain for one assistant: itself first, then its fallback.
 * Cycle-safe, because a misconfigured table must not hang a request.
 */
export function providerChain(provider: Provider): Provider[] {
  const chain: Provider[] = [provider];
  let next = PROVIDERS[provider].fallback;
  while (next && !chain.includes(next)) {
    chain.push(next);
    next = PROVIDERS[next].fallback;
  }
  return chain;
}

/**
 * A provider error that is really a rejected credential.
 *
 * Google answers an invalid key with `400 INVALID_ARGUMENT` ("API key not
 * valid") rather than 401, and OpenRouter answers a deleted key with
 * `401 {"error":{"message":"User not found."}}`. Treating the Google case as a
 * *model* problem burned a request per model before giving up, so the body is
 * inspected once and the key is retired instead.
 */
export function looksLikeKeyRejection(
  status: number,
  body: string | null | undefined,
): boolean {
  if (status === 401 || status === 403) return true;
  if (status !== 400 && status !== 404) return false;
  const text = (body ?? "").toLowerCase();
  if (!text) return false;
  return /invalid auth key|api key not valid|invalid api key|request had invalid authentication|user not found|no auth credentials|incorrect api key|unauthorized/.test(
    text,
  );
}
