/**
 * WIRE-LEVEL PROVIDER TRANSPORTS.
 *
 * An API key belongs to exactly one provider, and each provider speaks a
 * different dialect. Sending a Google key to OpenRouter (or an Anthropic key to
 * `api.openai.com`) is what produced "The AI provider dismissed the request":
 * the endpoint, the auth header, the request payload and the response shape
 * were all OpenAI-shaped, so every non-OpenAI credential was refused even
 * though it was perfectly valid.
 *
 * This module is the single place that maps a provider id to
 *
 *   1. its real endpoint,
 *   2. its real auth header (`x-goog-api-key`, `x-api-key` or `Bearer`),
 *   3. its real request body, and
 *   4. a parser for both the buffered and the streamed response.
 *
 * It has no Convex or Node-only imports so the buffered action (`chat:send`) and
 * the SSE endpoint (`/ai/stream`) can share it, and it never receives a key
 * except to place it in the outgoing header.
 */

export type WireProvider =
  | "google"
  | "openai"
  | "anthropic"
  | "deepseek"
  | "openrouter";

export interface WireProviderMeta {
  label: string;
  /** Current, non-retired model ids, most-preferred first. */
  models: string[];
}

export const WIRE_PROVIDERS: Record<WireProvider, WireProviderMeta> = {
  google: {
    label: "Google Gemini",
    models: ["gemini-2.5-flash", "gemini-flash-latest", "gemini-2.0-flash"],
  },
  openai: {
    label: "OpenAI",
    // A chat-completions key. gpt-4o-mini is the cheap default, gpt-4o the
    // higher-quality fallback.
    models: ["gpt-4o-mini", "gpt-4o"],
  },
  anthropic: {
    label: "Anthropic",
    models: [
      "claude-sonnet-4-5",
      "claude-3-7-sonnet-latest",
      "claude-3-5-haiku-latest",
    ],
  },
  deepseek: {
    label: "DeepSeek",
    models: ["deepseek-chat", "deepseek-reasoner"],
  },
  openrouter: {
    label: "OpenRouter",
    models: [
      "openai/gpt-4o-mini",
      "google/gemini-2.0-flash-001",
      "meta-llama/llama-3.3-70b-instruct",
    ],
  },
};

export const WIRE_PROVIDER_IDS = Object.keys(WIRE_PROVIDERS) as WireProvider[];

/** A model slug that is plausible for a provider (guards cross-provider ids). */
function modelsFor(provider: WireProvider, preferred: string[]): string[] {
  const defaults = WIRE_PROVIDERS[provider].models;
  const own = preferred.filter((model) => {
    if (!model) return false;
    if (provider === "openrouter") return model.includes("/") || defaults.includes(model);
    if (provider === "google") return /^gemini/i.test(model);
    if (provider === "anthropic") return /^claude/i.test(model);
    if (provider === "deepseek") return /^deepseek/i.test(model);
    if (provider === "openai") return !model.includes("/") && !/^gemini|^claude|^deepseek/i.test(model);
    return false;
  });
  const out: string[] = [];
  for (const model of [...own, ...defaults]) {
    if (!out.includes(model)) out.push(model);
  }
  return out;
}

/**
 * Best guess at the provider from the credential's own format.
 *
 * Google keys are matched before the generic `sk-` rule so an `AIza…` key can
 * never be routed to an OpenAI-compatible endpoint.
 */
export function detectWireProvider(raw: string | null | undefined): WireProvider | null {
  const key = (raw ?? "").trim();
  if (!key) return null;
  if (/^AIza[0-9A-Za-z_-]{10,}$/.test(key) || /^AQ\.[0-9A-Za-z_-]{10,}$/.test(key)) {
    return "google";
  }
  if (/^sk-ant-/i.test(key)) return "anthropic";
  if (/^sk-or-(v1-)?/i.test(key)) return "openrouter";
  if (/^sk-proj-/i.test(key)) return "openai";
  if (/^sk-[A-Za-z0-9]{20,}$/.test(key)) return "openai";
  if (/^sk-[a-f0-9]{32}$/i.test(key)) return "deepseek";
  return null;
}

/** An explicit owner choice wins; otherwise the key's format decides. */
export function resolveWireProvider(
  explicit: string | null | undefined,
  key: string,
): WireProvider | null {
  const chosen = (explicit ?? "").trim().toLowerCase();
  if ((WIRE_PROVIDER_IDS as string[]).includes(chosen)) {
    return chosen as WireProvider;
  }
  return detectWireProvider(key);
}

/**
 * Wire dialect a candidate key must use for a plan whose OpenAI-compatible
 * endpoint is `planUrl`, or `null` to keep that endpoint.
 *
 * An explicit owner choice always wins. Without one the *key's own format*
 * decides, which is the difference between a working Google key and the
 * "HTTP 402 / OpenRouter rejected the key" report: a key pasted on
 * "Auto-detect" (or bound as a deployment secret) used to be POSTed to the
 * plan's OpenRouter endpoint, where it is not an OpenRouter credential at all.
 *
 * OpenRouter keys keep the plan endpoint when it already points at OpenRouter,
 * so a deployment URL override still applies; everywhere else they are routed
 * to the real OpenRouter route instead of a Google surface.
 */
export function resolveWireForPlan(
  explicit: string | null | undefined,
  key: string,
  planUrl: string,
): WireProvider | null {
  const chosen = (explicit ?? "").trim().toLowerCase();
  if ((WIRE_PROVIDER_IDS as string[]).includes(chosen)) {
    return chosen as WireProvider;
  }
  const detected = detectWireProvider(key);
  if (!detected) return null;
  if (detected === "openrouter") {
    return /openrouter\.ai/i.test(planUrl) ? null : "openrouter";
  }
  return detected;
}

export interface WireRequestArgs {
  provider: WireProvider;
  key: string;
  model: string;
  system: string;
  prompt: string;
  /** `data:` URLs, forwarded to Gemini as inline parts. */
  images?: string[];
  stream: boolean;
  maxTokens?: number;
}

export interface WireRequest {
  url: string;
  headers: Record<string, string>;
  body: string;
}

const OPENAI_LIKE_URLS: Record<"openai" | "deepseek" | "openrouter", string> = {
  openai: "https://api.openai.com/v1/chat/completions",
  deepseek: "https://api.deepseek.com/chat/completions",
  openrouter: "https://openrouter.ai/api/v1/chat/completions",
};

function dataUrlPart(url: string): { mimeType: string; data: string } | null {
  const match = /^data:([^;,]+);base64,(.+)$/is.exec(url);
  if (!match) return null;
  return { mimeType: match[1], data: match[2].replace(/\s+/g, "") };
}

/**
 * Build the exact HTTP request one provider expects.
 *
 * Google uses the native Generative Language API (`:generateContent` /
 * `:streamGenerateContent?alt=sse`) with `x-goog-api-key`; Anthropic uses the
 * Messages API with `x-api-key` and a pinned `anthropic-version`; OpenAI,
 * DeepSeek and OpenRouter share the chat-completions shape with a bearer key.
 */
export function buildWireRequest(args: WireRequestArgs): WireRequest {
  const { provider, key, model, system, prompt, images, stream } = args;
  const maxTokens = args.maxTokens ?? 4096;

  if (provider === "google") {
    const method = stream ? "streamGenerateContent?alt=sse" : "generateContent";
    const parts: Array<Record<string, unknown>> = [{ text: prompt }];
    for (const image of images ?? []) {
      const inline = dataUrlPart(image);
      if (inline) parts.push({ inline_data: inline });
    }
    return {
      url: `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
        model,
      )}:${method}`,
      headers: {
        "Content-Type": "application/json",
        "x-goog-api-key": key,
      },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: system }] },
        contents: [{ role: "user", parts }],
        generationConfig: { maxOutputTokens: maxTokens, temperature: 0.7 },
      }),
    };
  }

  if (provider === "anthropic") {
    const content: Array<Record<string, unknown>> = [{ type: "text", text: prompt }];
    for (const image of images ?? []) {
      const inline = dataUrlPart(image);
      if (inline) {
        content.push({
          type: "image",
          source: { type: "base64", media_type: inline.mimeType, data: inline.data },
        });
      }
    }
    return {
      url: "https://api.anthropic.com/v1/messages",
      headers: {
        "Content-Type": "application/json",
        "x-api-key": key,
        "anthropic-version": "2023-06-01",
      },
      body: JSON.stringify({
        model,
        max_tokens: maxTokens,
        system,
        stream,
        messages: [{ role: "user", content }],
      }),
    };
  }

  const userContent =
    images && images.length > 0
      ? [
          { type: "text", text: prompt },
          ...images.map((url) => ({ type: "image_url", image_url: { url } })),
        ]
      : prompt;

  return {
    url: OPENAI_LIKE_URLS[provider],
    headers: {
      Authorization: `Bearer ${key}`,
      "Content-Type": "application/json",
      ...(provider === "openrouter"
        ? { "HTTP-Referer": "https://the-archive.app", "X-Title": "The Archive" }
        : {}),
    },
    body: JSON.stringify({
      model,
      stream,
      messages: [
        { role: "system", content: system },
        { role: "user", content: userContent },
      ],
    }),
  };
}

/**
 * Text out of a buffered (non-streamed) response.
 *
 * Each provider nests the answer differently; a shape the provider did not
 * actually send yields `""` rather than throwing, so the caller can advance to
 * the next model instead of surfacing an opaque parse error.
 */
export function extractWireText(provider: WireProvider, json: unknown): string {
  const data = (json ?? {}) as Record<string, any>;
  if (provider === "google") {
    const parts = data.candidates?.[0]?.content?.parts;
    if (Array.isArray(parts)) {
      return parts
        .map((part: any) => (typeof part?.text === "string" ? part.text : ""))
        .join("")
        .trim();
    }
    return "";
  }
  if (provider === "anthropic") {
    const content = data.content;
    if (Array.isArray(content)) {
      return content
        .map((part: any) =>
          part?.type === "text" && typeof part.text === "string" ? part.text : "",
        )
        .join("")
        .trim();
    }
    return "";
  }
  return data.choices?.[0]?.message?.content?.trim() ?? "";
}

/** One streamed delta. Google, Anthropic and OpenAI each frame it differently. */
export function extractWireDelta(provider: WireProvider, payload: unknown): string {
  const data = (payload ?? {}) as Record<string, any>;
  if (provider === "google") {
    const parts = data.candidates?.[0]?.content?.parts;
    if (Array.isArray(parts)) {
      return parts
        .map((part: any) => (typeof part?.text === "string" ? part.text : ""))
        .join("");
    }
    return "";
  }
  if (provider === "anthropic") {
    if (data.type === "content_block_delta" && typeof data.delta?.text === "string") {
      return data.delta.text;
    }
    return "";
  }
  return data.choices?.[0]?.delta?.content ?? data.choices?.[0]?.message?.content ?? "";
}

/** Short, non-secret reason from a provider's error body. */
export function wireErrorReason(provider: WireProvider, body: string): string {
  const text = (body ?? "").trim();
  if (!text) return "";
  try {
    const parsed = JSON.parse(text) as Record<string, any>;
    const message =
      (provider === "google"
        ? parsed.error?.message
        : provider === "anthropic"
          ? parsed.error?.message
          : parsed.error?.message) ??
      parsed.message ??
      parsed.detail;
    if (typeof message === "string" && message.trim()) {
      return message.trim().replace(/\s+/g, " ").slice(0, 140);
    }
  } catch {
    /* plain-text error body */
  }
  return text.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim().slice(0, 140);
}

/** Model list to try against one provider, restricted to that provider's ids. */
export function wireModels(provider: WireProvider, preferred: string[]): string[] {
  return modelsFor(provider, preferred);
}
