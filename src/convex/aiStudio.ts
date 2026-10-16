import { getAuthUserId } from "@convex-dev/auth/server";
import { internal } from "./_generated/api";
import { httpAction, query } from "./_generated/server";
import { aiFailureMessage, keyCandidates } from "./aiKeys";

/**
 * AI STUDIO — the server-side streaming brain shared by Cerebro Studio and the
 * AI Modules hub.
 *
 * Why this lives here and not in the browser:
 *
 *   - `GEMINI_API_KEY`, `HENDERSON_AI_OPENROUTER_KEY` and
 *     `ARCHIVE_AI_OPENROUTER_KEY` are deployment secrets. Anything read from
 *     the client bundle is public, so the model call has to happen on the
 *     server. This module never returns a key in any shape.
 *   - Cerebro Studio needs *token-by-token* output (live captions, script to
 *     video, timeline authoring). Convex actions (and `chat:send`) return a
 *     single JSON value, so a long generation would sit behind one spinner.
 *     HTTP actions can return a body as a `ReadableStream`, which is what makes
 *     real-time rendering possible, so the streaming endpoint is an HTTP action
 *     registered on `/ai/stream`.
 *
 * Transport shape (one line per event, standard SSE framing):
 *
 *     data: {"delta":"Once "}
 *     data: {"delta":"upon a time"}
 *     data: {"done":true,"text":"Once upon a time"}
 *     data: {"error":"..."}          ← terminal on failure
 *
 * Both providers are reached through their OpenAI-compatible chat-completions
 * surface (`stream: true`), so there is exactly one upstream parsing path and
 * adding a provider is a data change, not a code change.
 */

const MAX_PROMPT_CHARS = 24000;
const MAX_SYSTEM_CHARS = 8000;

export type Provider = "gemini" | "archive" | "henderson";

interface ProviderConfig {
  /** OpenAI-compatible chat-completions endpoint. */
  url: string;
  /**
   * Deployment env vars, most-preferred first. Several spellings are accepted
   * because the same Google key is commonly bound as `GEMINI_API_KEY` or
   * `GOOGLE_API_KEY` depending on who provisioned it.
   */
  envKeys: string[];
  /**
   * Models tried in order. A provider 404/400s on an unknown slug, so the
   * first entry that answers is used; this keeps the studio working when a
   * model is renamed or retired underneath us.
   */
  models: string[];
  /** Persona prepended when the caller supplies no system prompt. */
  persona: string;
  /** Allows the Master Owner's saved OpenRouter key as a last resort. */
  allowMasterFallback: boolean;
}

export const PROVIDERS: Record<Provider, ProviderConfig> = {
  gemini: {
    url: "https://generativelanguage.googleapis.com/v1beta/openai/chat/completions",
    envKeys: ["GEMINI_API_KEY", "GOOGLE_API_KEY", "GOOGLE_GENERATIVE_AI_API_KEY"],
    // Verified against the live deployment: the hardcoded slugs this file used
    // to name (`gemini-2.5-flash`, `gemini-2.0-flash`) now answer 404 — Google
    // retires them out from under callers. The `-latest` alias tracks whatever
    // the current flash model is, and the specific slugs after it are the
    // documented successors, so the studio keeps working across renames.
    // `GEMINI_MODEL` may be bound on the deployment to pin one explicitly.
    models: [
      ...(process.env.GEMINI_MODEL ? [process.env.GEMINI_MODEL] : []),
      "gemini-flash-latest",
      "gemini-3.8-flash",
      "gemini-3.1-pro-preview",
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
 * as an unexplained AI failure. Every key on this deployment does in fact carry
 * a trailing newline, so this sanitisation is load-bearing rather than
 * defensive.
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

/** AI streaming allowance per signed-in session (fixed 60s window). */
const AI_STREAM_LIMIT = 20;
const AI_STREAM_WINDOW_MS = 60_000;

const isProvider = (value: unknown): value is Provider =>
  value === "gemini" || value === "archive" || value === "henderson";

/**
 * CORS headers for the streaming endpoint.
 *
 * The Archive is served from several origins (the Freebuff preview, Vercel and
 * localhost) and the request carries an `Authorization` header, which makes it
 * non-simple: the browser sends a preflight first. The origin is therefore
 * reflected rather than pinned to one host — the endpoint still requires a
 * valid Convex identity, so reflecting the origin grants no access on its own.
 */
function corsHeaders(origin: string | null): Record<string, string> {
  return {
    "Access-Control-Allow-Origin": origin ?? "*",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, Authorization",
    "Access-Control-Max-Age": "86400",
    Vary: "origin",
  };
}

const jsonHeaders = (origin: string | null): Record<string, string> => ({
  "Content-Type": "application/json",
  ...corsHeaders(origin),
});

/** Preflight for `POST /ai/stream`. */
export const streamPreflight = httpAction(async (_ctx, request) => {
  return new Response(null, {
    status: 204,
    headers: corsHeaders(request.headers.get("Origin")),
  });
});

/**
 * `POST /ai/stream` — authenticated SSE proxy.
 *
 * Body: `{ provider, prompt, system? }`.
 * Reply: `text/event-stream` of `{delta}` chunks ending in `{done}` (or
 * `{error}`). Nothing about the upstream key, request or error body is echoed.
 */
export const streamAi = httpAction(async (ctx, request) => {
  const origin = request.headers.get("Origin");

  const identity = await ctx.auth.getUserIdentity();
  if (!identity) {
    return new Response(
      JSON.stringify({ error: "Sign in to use AI Studio." }),
      { status: 401, headers: jsonHeaders(origin) },
    );
  }

  // Per-session throttle: this endpoint spends the deployment's upstream API
  // key, so a single looping client must not be able to drain it. The limiter
  // fails open (see `rateLimit.ts`), so it can only ever slow a caller down —
  // it can never 500 the endpoint itself.
  try {
    const limited = await ctx.runMutation(internal.rateLimit.consume, {
      key: `ai-stream:${identity.subject}`,
      limit: AI_STREAM_LIMIT,
      windowMs: AI_STREAM_WINDOW_MS,
    });
    if (!limited.allowed) {
      const retryAfter = Math.max(1, Math.ceil(limited.retryAfterMs / 1000));
      return new Response(
        JSON.stringify({
          error: `Too many AI requests. Try again in ${retryAfter}s.`,
        }),
        {
          status: 429,
          headers: { ...jsonHeaders(origin), "Retry-After": String(retryAfter) },
        },
      );
    }
  } catch {
    /* fail open — a limiter outage must not become an endpoint outage */
  }

  let body: { provider?: unknown; prompt?: unknown; system?: unknown };
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return new Response(JSON.stringify({ error: "Malformed request body." }), {
      status: 400,
      headers: jsonHeaders(origin),
    });
  }

  if (!isProvider(body.provider)) {
    return new Response(JSON.stringify({ error: "Unknown AI provider." }), {
      status: 400,
      headers: jsonHeaders(origin),
    });
  }

  const prompt = typeof body.prompt === "string" ? body.prompt.trim() : "";
  if (!prompt) {
    return new Response(JSON.stringify({ error: "Nothing to send." }), {
      status: 400,
      headers: jsonHeaders(origin),
    });
  }
  if (prompt.length > MAX_PROMPT_CHARS) {
    return new Response(
      JSON.stringify({ error: `Prompt too long (max ${MAX_PROMPT_CHARS}).` }),
      { status: 413, headers: jsonHeaders(origin) },
    );
  }

  const provider = body.provider;
  const config = PROVIDERS[provider];

  // Deployment key first, then the Master Owner's saved key, so a key the
  // provider refuses (401/403) can be replaced from inside the app. The saved
  // key is read through an internal query so it is never exposed as a public
  // function, and sanitised here too because it arrives through a form field
  // where a stray space or a copied `Bearer ` prefix is easy to introduce.
  let masterKey: string | null = null;
  if (config.allowMasterFallback) {
    const saved = await ctx.runQuery(internal.masterApiKey.readSystemKey, {});
    masterKey = saved ? sanitizeKey(saved) || null : null;
  }
  const candidates = keyCandidates(resolveProviderKey(provider), masterKey);

  if (candidates.length === 0) {
    return new Response(
      JSON.stringify({
        error:
          "No AI key is configured for this assistant yet. Add it to the " +
          "deployment environment (GEMINI_API_KEY / HENDERSON_AI_OPENROUTER_KEY / " +
          "ARCHIVE_AI_OPENROUTER_KEY).",
      }),
      { status: 503, headers: jsonHeaders(origin) },
    );
  }

  const system = (
    typeof body.system === "string" && body.system.trim()
      ? body.system
      : config.persona
  ).slice(0, MAX_SYSTEM_CHARS);

  const encoder = new TextEncoder();
  const abort = new AbortController();

  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      const send = (payload: Record<string, unknown>) => {
        controller.enqueue(
          encoder.encode(`data: ${JSON.stringify(payload)}\n\n`),
        );
      };

      try {
        let upstream: Response | null = null;
        let lastStatus = 0;
        let attempts = 0;

        // Every key against every model, in order. A provider that refuses the
        // key itself (401/403/402) would refuse every model too, so the next key
        // is tried immediately; any other failure advances the model list, since
        // a renamed or retired slug is what usually causes it.
        keyLoop: for (const candidate of candidates) {
          for (const model of config.models) {
            attempts += 1;
            const attempt = await fetch(config.url, {
              method: "POST",
              signal: abort.signal,
              headers: {
                Authorization: `Bearer ${candidate.key}`,
                "Content-Type": "application/json",
              },
              body: JSON.stringify({
                model,
                stream: true,
                messages: [
                  { role: "system", content: system },
                  { role: "user", content: prompt },
                ],
              }),
            });

            if (attempt.ok && attempt.body) {
              upstream = attempt;
              break keyLoop;
            }
            // Consume/cancel the failed response so the socket is released
            // before the next attempt.
            lastStatus = attempt.status;
            await attempt.body?.cancel().catch(() => {});
            if (
              attempt.status === 401 ||
              attempt.status === 403 ||
              attempt.status === 402
            ) {
              break;
            }
          }
        }

        if (!upstream?.body) {
          send({
            error: aiFailureMessage(
              lastStatus,
              attempts,
              config.models.length,
            ),
          });
          return;
        }

        const reader = upstream.body.getReader();
        const decoder = new TextDecoder();
        let buffer = "";
        let text = "";

        for (;;) {
          const { value, done } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });

          // SSE frames are newline-delimited; keep the trailing partial line
          // in the buffer so a chunk split mid-line is not lost.
          const lines = buffer.split("\n");
          buffer = lines.pop() ?? "";

          for (const raw of lines) {
            const line = raw.trim();
            if (!line.startsWith("data:")) continue;
            const payload = line.slice(5).trim();
            if (!payload || payload === "[DONE]") continue;

            let delta = "";
            try {
              const parsed = JSON.parse(payload) as {
                choices?: {
                  delta?: { content?: string };
                  message?: { content?: string };
                }[];
                error?: { message?: string };
              };
              if (parsed.error?.message) {
                send({ error: parsed.error.message });
                return;
              }
              delta =
                parsed.choices?.[0]?.delta?.content ??
                parsed.choices?.[0]?.message?.content ??
                "";
            } catch {
              // A keep-alive comment or a partial frame — skip it.
              continue;
            }

            if (delta) {
              text += delta;
              send({ delta });
            }
          }
        }

        send({ done: true, text });
      } catch (error) {
        if (!abort.signal.aborted) {
          send({
            error:
              "Lost the connection to the AI provider. Check your connection and try again.",
          });
        }
        void error;
      } finally {
        try {
          controller.close();
        } catch {
          // Already closed by the client navigating away.
        }
      }
    },
    cancel() {
      abort.abort();
    },
  });

  return new Response(stream, {
    status: 200,
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
      ...corsHeaders(origin),
    },
  });
});

/**
 * Which assistants have a key bound. Booleans only — a key value never crosses
 * this boundary, so the studio can show "key missing" instead of failing a
 * generation.
 */
export const keyStatus = query({
  args: {},
  handler: async (ctx): Promise<Record<Provider, boolean>> => {
    const userId = await getAuthUserId(ctx);
    if (!userId) return { gemini: false, archive: false, henderson: false };
    return {
      gemini: Boolean(resolveProviderKey("gemini")),
      archive: Boolean(resolveProviderKey("archive")),
      henderson: Boolean(resolveProviderKey("henderson")),
    };
  },
});

