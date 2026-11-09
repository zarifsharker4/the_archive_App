import { getAuthUserId } from "@convex-dev/auth/server";
import { api, internal } from "./_generated/api";
import { httpAction, query } from "./_generated/server";
import { isOwnerTag } from "./util";
import { aiFailureMessage, keyCandidates } from "./aiKeys";
import {
  PROVIDERS,
  hasProviderKey,
  looksLikeKeyRejection,
  providerChain,
  resolveProviderKey,
  sanitizeKey,
  type Provider,
} from "./aiProviders";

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
 * Every provider is reached through its OpenAI-compatible chat-completions
 * surface (`stream: true`), so there is exactly one upstream parsing path and
 * adding a provider is a data change (`./aiProviders`), not a code change.
 *
 * Key resolution per request, most-preferred first:
 *
 *   1. the caller's own saved key for this assistant (`aiUserKeys`) — an
 *      explicit replacement, so a member paying for their own key never spends
 *      the owner's credits;
 *   2. the assistant's dedicated deployment key (the system-wide default);
 *   3. the Dungeon Master's saved system-wide key.
 *
 * If every key for the assistant is refused, the same prompt and persona are
 * retried on the assistant's fallback transport (see `PROVIDERS[x].fallback`)
 * before any error is returned, so one revoked key cannot take a whole
 * assistant offline.
 */

const MAX_PROMPT_CHARS = 24000;
/** Harrington is a builder: one prompt legitimately carries a whole project. */
const MAX_HARRINGTON_PROMPT_CHARS = 120_000;
const MAX_SYSTEM_CHARS = 8000;
/** At most this many images ride one Harrington request. */
const MAX_ATTACHMENTS = 4;
/** A single image data URL may not exceed this many characters (~6 MB). */
const MAX_ATTACHMENT_CHARS = 8_000_000;

export { PROVIDERS, resolveProviderKey, sanitizeKey };
export type { Provider };

/** AI streaming allowance per signed-in session (fixed 60s window). */
const AI_STREAM_LIMIT = 20;
const AI_STREAM_WINDOW_MS = 60_000;

const isProvider = (value: unknown): value is Provider =>
  value === "cerebro" ||
  value === "gemini" ||
  value === "archive" ||
  value === "henderson" ||
  value === "harrington";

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
          headers: {
            ...jsonHeaders(origin),
            "Retry-After": String(retryAfter),
          },
        },
      );
    }
  } catch {
    /* fail open — a limiter outage must not become an endpoint outage */
  }

  let body: {
    provider?: unknown;
    prompt?: unknown;
    system?: unknown;
    attachments?: unknown;
  };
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

  const provider = body.provider;

  /**
   * Harrington AI is a Premium module, enforced here rather than in the UI.
   *
   * The Grid tile, the route guard and the tile badge are presentation; this is
   * the boundary that actually stops a free or guest session from spending the
   * Dungeon Master's key. Anonymous guests and Co-Owners without an active Pro
   * entitlement are refused exactly like a signed-out visitor.
   */
  if (provider === "harrington") {
    const me = await ctx.runQuery(api.users.currentUser, {});
    const tag = me?.tag ?? "";
    const guest = !!me?.isAnonymous || /^@guest_\d+$/i.test(tag.trim());
    const pro =
      !guest &&
      (isOwnerTag(tag) || (!!me?.proUnlocked && !me?.premiumRevokedAt));
    if (!me || !pro) {
      return new Response(
        JSON.stringify({
          error:
            "Harrington AI is a Premium module. Sign in with a Pro account to use it.",
        }),
        { status: 403, headers: jsonHeaders(origin) },
      );
    }
  }

  const prompt = typeof body.prompt === "string" ? body.prompt.trim() : "";
  if (!prompt) {
    return new Response(JSON.stringify({ error: "Nothing to send." }), {
      status: 400,
      headers: jsonHeaders(origin),
    });
  }
  const promptLimit =
    provider === "harrington" ? MAX_HARRINGTON_PROMPT_CHARS : MAX_PROMPT_CHARS;
  if (prompt.length > promptLimit) {
    return new Response(
      JSON.stringify({ error: `Prompt too long (max ${promptLimit}).` }),
      { status: 413, headers: jsonHeaders(origin) },
    );
  }

  /**
   * Images travel as `data:` URLs and are forwarded as OpenAI-style
   * `image_url` content parts, which is how the Gemini compatibility layer
   * accepts vision input. Only well-formed image data URLs are forwarded, and
   * the count/size caps stop a request from becoming an upload channel.
   */
  const images: string[] = [];
  if (Array.isArray(body.attachments)) {
    for (const raw of body.attachments.slice(0, MAX_ATTACHMENTS)) {
      if (!raw || typeof raw !== "object") continue;
      const dataUrl = (raw as { dataUrl?: unknown }).dataUrl;
      if (
        typeof dataUrl === "string" &&
        /^data:image\/(png|jpe?g|webp|gif);base64,[a-z0-9+/=\s]+$/i.test(
          dataUrl,
        ) &&
        dataUrl.length <= MAX_ATTACHMENT_CHARS
      ) {
        images.push(dataUrl);
      }
    }
  }

  const userContent =
    images.length > 0
      ? [
          { type: "text", text: prompt },
          ...images.map((url) => ({ type: "image_url", image_url: { url } })),
        ]
      : prompt;

  const config = PROVIDERS[provider];

  // The caller's own keys (if any) plus the Dungeon Master's saved fallback key,
  // read through internal queries so neither can be reached from a browser.
  // The saved key is sanitised here too because it arrives through a form field
  // where a stray space or a copied `Bearer ` prefix is easy to introduce.
  const personal = await ctx.runQuery(internal.aiUserKeys.keysForUser, {
    subject: identity.subject,
  });
  const chain = providerChain(provider);
  let masterKey: string | null = null;
  let harringtonKey: string | null = null;
  if (chain.some((p) => PROVIDERS[p].allowMasterFallback)) {
    const saved = await ctx.runQuery(internal.masterApiKey.readSystemKey, {});
    masterKey = saved ? sanitizeKey(saved) || null : null;
  }
  // Harrington has its own master key (a Google AI Studio credential), so it
  // is resolved separately from the system-wide OpenRouter key.
  if (chain.includes("harrington")) {
    const saved = await ctx.runQuery(internal.masterApiKey.readHarringtonKey, {});
    harringtonKey = saved ? sanitizeKey(saved) || null : null;
  }

  // One plan per transport in the chain (assistant first, its fallback after),
  // each carrying the keys that may serve it.
  const plans = chain.map((p) => ({
    url: PROVIDERS[p].url,
    models: PROVIDERS[p].models,
    keys: keyCandidates(
      resolveProviderKey(p),
      p === "harrington"
        ? harringtonKey
        : PROVIDERS[p].allowMasterFallback
          ? masterKey
          : null,
      personal[p],
    ),
  }));
  const usable = plans.filter((plan) => plan.keys.length > 0);

  if (usable.length === 0) {
    return new Response(
      JSON.stringify({
        error:
          "No AI key is configured for this assistant yet. The Dungeon Master " +
          "can set CEREBRO_OPENROUTER_KEY / OPENROUTER_API_KEY on the " +
          "deployment, or you can paste your own OpenRouter key in API " +
          "Integrations → My AI keys.",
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
        let lastSource: "personal" | "deployment" | "master" = "deployment";

        // Plan (transport) → key → model. A refused credential (401/403, or
        // Google's 400 "API key not valid") retires that key immediately,
        // because it would refuse every model; any other failure advances the
        // model list, since a renamed or retired slug is what usually causes it.
        keyLoop: for (const plan of usable) {
          for (const candidate of plan.keys) {
            for (const model of plan.models) {
              attempts += 1;
              const attempt = await fetch(plan.url, {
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
                    { role: "user", content: userContent },
                  ],
                }),
              });

              if (attempt.ok && attempt.body) {
                upstream = attempt;
                break keyLoop;
              }

              lastStatus = attempt.status;
              lastSource = candidate.source;
              // Read the failure body once: it is the only way to tell a
              // rejected key (Google's 400) from a retired model (404).
              const detail =
                attempt.status >= 400
                  ? await attempt
                      .text()
                      .catch(() => "")
                      .then((text) => text.slice(0, 600))
                  : "";
              if (looksLikeKeyRejection(attempt.status, detail)) break;
              if (attempt.status === 402) break;
            }
          }
        }

        if (!upstream?.body) {
          send({
            error: aiFailureMessage(
              lastStatus,
              attempts,
              config.models.length,
              { personal: lastSource === "personal" },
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
 * Which assistants can answer right now, for the *calling* member.
 *
 * Booleans only — a key value never crosses this boundary, so the studios can
 * show "key missing" instead of failing a generation. A personal key, the
 * assistant's own deployment key, or a working fallback transport all count as
 * ready, which is exactly what the request path will do.
 */
export const keyStatus = query({
  args: {},
  handler: async (ctx): Promise<Record<Provider, boolean>> => {
    const userId = await getAuthUserId(ctx);
    const user = userId ? await ctx.db.get(userId) : null;
    const personal = user?.aiKeys ?? {};

    const ready = (provider: Provider): boolean =>
      Boolean(sanitizeKey(personal[provider] ?? "")) ||
      hasProviderKey(provider) ||
      providerChain(provider)
        .slice(1)
        .some((fallback) => hasProviderKey(fallback));

    return {
      cerebro: ready("cerebro"),
      gemini: ready("gemini"),
      archive: ready("archive"),
      henderson: ready("henderson"),
      harrington: ready("harrington"),
    };
  },
});
