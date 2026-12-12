/**
 * Universal AI API key catalogue and prefix detection.
 *
 * The Archive used to ask a member to pick a provider from a dropdown before
 * pasting their key. That is easy to get wrong and it hid the fact that most
 * providers use one OpenAI-compatible shape. This module is the single table
 * that describes every supported provider, its base URL, how it authenticates
 * and which key prefixes point at it.
 *
 * It has no imports, so it is safe to bundle in the browser, in Convex and in a
 * plain verification script. Probes live in `convex/aiKeyDetect.ts`; this file
 * only answers "which providers could own this key, in what order".
 */

export interface AiProviderInfo {
  /** Stable id used by detection and storage. */
  id: string;
  /** Name shown to the user once a key matches. */
  label: string;
  /** OpenAI-compatible base URL, or the provider's native API root. */
  baseUrl: string;
  /** Full URL used for a lightweight verification probe. */
  probeUrl: string;
  /** How the probe authenticates. */
  auth: "bearer" | "x-api-key" | "query";
  /** Key prefixes that strongly suggest this provider. */
  prefixes: string[];
  /** Default model ids used when this provider is asked for a completion. */
  models: string[];
  /** True when the endpoint speaks the OpenAI chat-completions protocol. */
  openAiCompatible: boolean;
}

export const AI_PROVIDERS: AiProviderInfo[] = [
  {
    id: "apinex",
    label: "APInex",
    baseUrl: "https://api.apinex.bond/v1",
    probeUrl: "https://api.apinex.bond/v1/models",
    auth: "bearer",
    prefixes: ["sk-apx"],
    // APInex answers `/v1/models` with its own catalogue, which does not use
    // OpenAI slugs. These two ids are present in that catalogue.
    models: ["gpt-6-luna", "claude-sonnet-5.5"],
    openAiCompatible: true,
  },
  {
    id: "openrouter",
    label: "OpenRouter",
    baseUrl: "https://openrouter.ai/api/v1",
    probeUrl: "https://openrouter.ai/api/v1/models",
    auth: "bearer",
    prefixes: ["sk-or-"],
    models: [
      "openai/gpt-4o-mini",
      "meta-llama/llama-3.3-70b-instruct",
      "google/gemini-2.0-flash-001",
    ],
    openAiCompatible: true,
  },
  {
    id: "anthropic",
    label: "Anthropic",
    baseUrl: "https://api.anthropic.com/v1",
    probeUrl: "https://api.anthropic.com/v1/models",
    auth: "x-api-key",
    prefixes: ["sk-ant-"],
    models: ["claude-sonnet-4-20250514", "claude-3-5-haiku-20241022"],
    openAiCompatible: false,
  },
  {
    id: "gemini",
    label: "Google Gemini",
    baseUrl: "https://generativelanguage.googleapis.com/v1beta/openai",
    probeUrl:
      "https://generativelanguage.googleapis.com/v1beta/openai/models",
    auth: "bearer",
    prefixes: ["AIza", "AQ."],
    models: ["gemini-flash-latest", "gemini-2.5-flash"],
    openAiCompatible: true,
  },
  {
    id: "openai",
    label: "OpenAI",
    baseUrl: "https://api.openai.com/v1",
    probeUrl: "https://api.openai.com/v1/models",
    auth: "bearer",
    prefixes: ["sk-proj-", "sk-svcacct-", "sk-admin-"],
    models: ["gpt-4o-mini", "gpt-4o"],
    openAiCompatible: true,
  },
  {
    id: "groq",
    label: "Groq",
    baseUrl: "https://api.groq.com/openai/v1",
    probeUrl: "https://api.groq.com/openai/v1/models",
    auth: "bearer",
    prefixes: ["gsk_"],
    models: ["llama-3.3-70b-versatile", "llama-3.1-8b-instant"],
    openAiCompatible: true,
  },
  {
    id: "xai",
    label: "xAI",
    baseUrl: "https://api.x.ai/v1",
    probeUrl: "https://api.x.ai/v1/models",
    auth: "bearer",
    prefixes: ["xai-"],
    models: ["grok-3-mini", "grok-3"],
    openAiCompatible: true,
  },
  {
    id: "nvidia",
    label: "NVIDIA",
    baseUrl: "https://integrate.api.nvidia.com/v1",
    probeUrl: "https://integrate.api.nvidia.com/v1/models",
    auth: "bearer",
    prefixes: ["nvapi-"],
    models: ["meta/llama-3.3-70b-instruct"],
    openAiCompatible: true,
  },
  {
    id: "fireworks",
    label: "Fireworks",
    baseUrl: "https://api.fireworks.ai/inference/v1",
    probeUrl: "https://api.fireworks.ai/inference/v1/models",
    auth: "bearer",
    prefixes: ["fw_"],
    models: ["accounts/fireworks/models/llama-v3p3-70b-instruct"],
    openAiCompatible: true,
  },
  {
    id: "deepseek",
    label: "DeepSeek",
    baseUrl: "https://api.deepseek.com/v1",
    probeUrl: "https://api.deepseek.com/models",
    auth: "bearer",
    // DeepSeek keys are plain `sk-…`, which is why probing decides between it
    // and OpenAI instead of the prefix alone.
    prefixes: ["sk-"],
    models: ["deepseek-chat", "deepseek-reasoner"],
    openAiCompatible: true,
  },
  {
    id: "mistral",
    label: "Mistral",
    baseUrl: "https://api.mistral.ai/v1",
    probeUrl: "https://api.mistral.ai/v1/models",
    auth: "bearer",
    prefixes: [],
    models: ["mistral-large-latest", "mistral-small-latest"],
    openAiCompatible: true,
  },
  {
    id: "together",
    label: "Together",
    baseUrl: "https://api.together.xyz/v1",
    probeUrl: "https://api.together.xyz/v1/models",
    auth: "bearer",
    prefixes: [],
    models: ["meta-llama/Llama-3.3-70B-Instruct-Turbo"],
    openAiCompatible: true,
  },
  {
    id: "cohere",
    label: "Cohere",
    baseUrl: "https://api.cohere.ai/compatibility/v1",
    probeUrl: "https://api.cohere.ai/v1/models",
    auth: "bearer",
    prefixes: [],
    models: ["command-r-plus", "command-r"],
    openAiCompatible: true,
  },
  {
    id: "custom",
    label: "Custom OpenAI-compatible endpoint",
    baseUrl: "",
    probeUrl: "",
    auth: "bearer",
    prefixes: [],
    models: [],
    openAiCompatible: true,
  },
];

/** Provider lookup by id, for reporting and storage. */
export function providerById(id: string): AiProviderInfo | null {
  return AI_PROVIDERS.find((provider) => provider.id === id) ?? null;
}

/** Strip a pasted `Bearer ` prefix, quotes and whitespace from a key. */
export function sanitizeApiKey(raw: string): string {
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

/** True when the key is long enough to be a real credential. */
export function looksLikeApiKey(raw: string): boolean {
  const key = sanitizeApiKey(raw);
  return key.length >= 16 && key.length <= 400;
}

/**
 * Providers that could own this key, prefix matches first.
 *
 * The plain `sk-` family is deliberately ordered OpenAI → DeepSeek → APInex →
 * OpenRouter, because those four prefixes overlap; the network probe in
 * `convex/aiKeyDetect.ts` then picks the one that actually answers. Providers
 * with no prefix (`mistral`, `together`, `cohere`) are tried last.
 */
export function detectCandidates(raw: string): AiProviderInfo[] {
  const key = sanitizeApiKey(raw);
  const prefixMatches: AiProviderInfo[] = [];
  const rest: AiProviderInfo[] = [];

  for (const provider of AI_PROVIDERS) {
    if (provider.id === "custom") continue;
    const matched = provider.prefixes.some(
      (prefix) =>
        key.toLowerCase().startsWith(prefix.toLowerCase()) &&
        prefix.length > 0,
    );
    if (matched) prefixMatches.push(provider);
    else rest.push(provider);
  }

  // Plain `sk-` keys would otherwise sit after `sk-or-`/`sk-ant-` matches only
  // by table order; keep the family in a predictable verification order.
  const ordered = [...prefixMatches, ...rest];
  const rank = (provider: AiProviderInfo) => {
    if (provider.id === "openai") return 0;
    if (provider.id === "deepseek") return 1;
    if (provider.id === "apinex") return 2;
    return 3;
  };
  const family = ordered.filter((provider) =>
    ["openai", "deepseek", "apinex", "openrouter"].includes(provider.id),
  );
  const others = ordered.filter(
    (provider) =>
      !["openai", "deepseek", "apinex", "openrouter"].includes(provider.id),
  );
  return [...family.sort((a, b) => rank(a) - rank(b)), ...others];
}

/**
 * A fast, offline guess from the key prefix only.
 *
 * The UI shows this immediately ("looks like an OpenRouter key, checking…")
 * while the network probe confirms it. It is never treated as final.
 */
export function guessProvider(raw: string): AiProviderInfo | null {
  const key = sanitizeApiKey(raw).toLowerCase();
  if (!key) return null;
  for (const provider of AI_PROVIDERS) {
    for (const prefix of provider.prefixes) {
      if (prefix && key.startsWith(prefix.toLowerCase())) {
        // `sk-` alone matches every OpenRouter and Anthropic key, so only trust
        // it when no more specific prefix did.
        if (prefix.toLowerCase() === "sk-" && provider.id === "deepseek") {
          const specific = AI_PROVIDERS.some(
            (other) =>
              other.id !== "deepseek" &&
              other.prefixes.some(
                (p) =>
                  p.toLowerCase() !== "sk-" &&
                  key.startsWith(p.toLowerCase()),
              ),
          );
          if (specific) continue;
        }
        return provider;
      }
    }
  }
  return null;
}

/** Masked display value: enough to recognise the key, never enough to use it. */
export function maskApiKey(raw: string): string {
  const key = sanitizeApiKey(raw);
  if (key.length <= 12) return "••••••";
  return `${key.slice(0, 6)}…${key.slice(-4)}`;
}
