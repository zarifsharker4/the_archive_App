import { getAuthUserId } from "@convex-dev/auth/server";
import { api, internal } from "./_generated/api";
import { httpAction, query } from "./_generated/server";
import { isOwnerTag } from "./util";
import { aiFailureDiagnostic, keyCandidates } from "./aiKeys";
import { keysForOption, modelsForOption } from "./aiHandlerConfig";
import {
  WIRE_PROVIDERS,
  buildWireRequest,
  extractWireDelta,
  extractWireText,
  resolveWireForPlan,
  wireErrorReason,
  wireModels,
  type WireProvider,
} from "./aiTransport";
import type { HandlerOption } from "../lib/api-handler-meta";
import {
  PROVIDERS,
  hasProviderKey,
  looksLikeKeyRejection,
  providerChain,
  resolveProviderKey,
  sanitizeKey,
  type Provider,
} from "./aiProviders";
import { resolveEndpoint } from "./apiHandler";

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
/**
 * Requested completion length for one reply.
 *
 * OpenRouter pre-authorises a request against the key's remaining credit and
 * answers 402 when the *requested* length is unaffordable ("You requested up to
 * 16384 tokens, but can only afford 1989"). Leaving `max_tokens` unset made a
 * funded key look like "HTTP 402: insufficient credits"; an affordability 402
 * now retries once with `RETRY_MAX_TOKENS`.
 */
const DEFAULT_MAX_TOKENS = 1600;
const RETRY_MAX_TOKENS = 512;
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

  /**
   * The consolidated Master Owner API Handler.
   *
   * Its five options feed this endpoint directly: Henderson/Archive/Harrington
   * contribute their own keys and models, and System-Wide AI contributes an
   * extra OpenRouter transport for every provider except Cerebro (which is
   * Gemini-only by design). Existing personal, deployment and master keys stay
   * in the chain, so nothing that worked before stops working.
   */
  // System-wide pool: merge the twenty-seven shipped OpenRouter keys on the
  // first AI request after a fresh deployment. Versioned server-side, so a key
  // the owner paused, revoked or deleted is never resurrected.
  await ctx
    .runMutation(internal.aiPool.ensureSeeded, {})
    .catch(() => undefined);

  const handlerConfig = await ctx
    .runQuery(internal.aiApiHandler.readHandlerConfigInternal, {})
    .catch(() => null);

  type AttemptKey = {
    key: string;
    source: "handler" | "deployment" | "master" | "personal";
    keyId?: string;
    /** Explicit provider the owner assigned to this handler key. */
    provider?: string;
    label?: string;
  };

  interface AttemptPlan {
    option: HandlerOption | null;
    url: string;
    models: string[];
    keys: AttemptKey[];
    /** Harrington fires its assigned models together; the rest run in order. */
    concurrent: boolean;
  }

  const handlerOptionFor: Partial<Record<Provider, HandlerOption>> = {
    henderson: "henderson",
    archive: "archive",
    harrington: "harrington",
  };

  const handlerSeeds = (
    p: Provider,
  ): { keys: AttemptKey[]; models: string[] } => {
    const option = handlerOptionFor[p];
    if (!handlerConfig || !option) return { keys: [], models: [] };
          return {
        keys: keysForOption(option, handlerConfig[option]).map((entry) => ({
          key: entry.key,
          source: "handler" as const,
          ...(entry.keyId ? { keyId: entry.keyId } : {}),
          ...(entry.provider ? { provider: entry.provider } : {}),
          ...(entry.label ? { label: entry.label } : {}),
        })),
        models: modelsForOption(option, handlerConfig[option]),
      };
  };

  // One plan per transport in the chain (assistant first, its fallback after),
  // each carrying the keys that may serve it.
  const plans: AttemptPlan[] = chain.map((p) => {
    const seeded = handlerSeeds(p);
    return {
      option: handlerOptionFor[p] ?? null,
      url: PROVIDERS[p].url,
      models: [...seeded.models, ...PROVIDERS[p].models],
      keys: [
        ...seeded.keys,
        ...keyCandidates(
          resolveProviderKey(p),
          p === "harrington"
            ? harringtonKey
            : PROVIDERS[p].allowMasterFallback
              ? masterKey
              : null,
          personal[p],
        ).map((candidate) => ({
          key: candidate.key,
          source: candidate.source as AttemptKey["source"],
        })),
      ],
      concurrent: p === "harrington",
    };
  });

  // System-Wide AI: the universal fallback transport. Appended last so an
  // assistant's own credentials are always preferred.
  if (handlerConfig && provider !== "cerebro") {
    const systemKeys = keysForOption("system", handlerConfig.system).map(
      (entry) => ({
        key: entry.key,
        source: "handler" as const,
        ...(entry.keyId ? { keyId: entry.keyId } : {}),
        ...(entry.provider ? { provider: entry.provider } : {}),
        ...(entry.label ? { label: entry.label } : {}),
      }),
    );
    if (systemKeys.length > 0) {
      plans.push({
        option: "system",
        url: resolveEndpoint("openrouter"),
        models: modelsForOption("system", handlerConfig.system),
        keys: systemKeys,
        concurrent: false,
      });
    }
  }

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
        let lastDetail = "";
        let lastLabel =
          provider === "harrington" || provider === "gemini"
            ? "Google Gemini"
            : "OpenRouter";
        // The provider dialect that actually answered, so the stream is parsed
        // with the right frame shape (Gemini, Anthropic or OpenAI-compatible).
        let activeWire: WireProvider | null = null;
        let usedModel = "";
        let attempts = 0;
        // The plan/key/model that actually answered. A dropped stream retries
        // this exact combination as one buffered completion instead of making
        // the writer start over (or read a dead-end error).
        let activeSpec: {
          url: string;
          key: string;
          model: string;
          wire: WireProvider | null;
        } | null = null;
        let lastKeyLabel: string | undefined;
        let lastOption: string | undefined;

        /**
         * Report one attempt back to the API Handler so its rotation state is
         * real: a rejected key is marked invalid and the cursor moves on, a 429
         * is marked rate-limited, a 402 is marked out of credit. A failed
         * bookkeeping write must never fail the user's request.
         */
        const recordHandlerOutcome = (
          option: HandlerOption | null,
          keyId: string | undefined,
          model: string,
          ok: boolean,
          status: number,
          error: string,
        ) => {
          if (!option || !keyId) return;
          const modelId = handlerConfig?.[option].models.find(
            (entry) => entry.value === model,
          )?.id;
          void ctx
            .runMutation(internal.aiApiHandler.markKeyResult, {
              option,
              keyId,
              ...(modelId ? { modelId } : {}),
              ok,
              ...(status ? { status } : {}),
              ...(error ? { error } : {}),
            })
            .catch(() => undefined);
        };

        /** One buffered completion, used when a stream breaks mid-reply. */
        const bufferedCompletion = async (spec: {
          url: string;
          key: string;
          model: string;
          wire: WireProvider | null;
        }): Promise<{
          ok: boolean;
          text: string;
          status: number;
          detail: string;
        }> => {
          try {
            const request = spec.wire
              ? buildWireRequest({
                  provider: spec.wire,
                  key: spec.key,
                  model: spec.model,
                  system,
                  prompt,
                  images,
                  stream: false,
                  maxTokens: DEFAULT_MAX_TOKENS,
                })
              : {
                  url: spec.url,
                  headers: {
                    Authorization: `Bearer ${spec.key}`,
                    "Content-Type": "application/json",
                  },
                  body: JSON.stringify({
                    model: spec.model,
                    stream: false,
                    max_tokens: DEFAULT_MAX_TOKENS,
                    messages: [
                      { role: "system", content: system },
                      { role: "user", content: userContent },
                    ],
                  }),
                };
            const response = await fetch(request.url, {
              method: "POST",
              headers: request.headers,
              body: request.body,
            });
            if (!response.ok) {
              const detail = await response
                .text()
                .catch(() => "")
                .then((value) => value.slice(0, 600));
              return {
                ok: false,
                text: "",
                status: response.status,
                detail: spec.wire
                  ? wireErrorReason(spec.wire, detail)
                  : detail.replace(/\s+/g, " ").slice(0, 140),
              };
            }
            const data = (await response.json().catch(() => null)) as unknown;
            if (!data) {
              return {
                ok: false,
                text: "",
                status: 502,
                detail: "the provider returned a non-JSON reply",
              };
            }
            const text = spec.wire
              ? extractWireText(spec.wire, data)
              : (((data as { choices?: { message?: { content?: string } }[] })
                  .choices?.[0]?.message?.content ?? "") as string).trim();
            if (!text) {
              return {
                ok: false,
                text: "",
                status: 502,
                detail: "the provider returned an empty completion",
              };
            }
            return { ok: true, text, status: 200, detail: "" };
          } catch (error) {
            return {
              ok: false,
              text: "",
              status: 0,
              detail: error instanceof Error ? error.message : "network error",
            };
          }
        };

        /** One streaming attempt against one model with one key. */
        const sendAttempt = async (
          url: string,
          key: string,
          model: string,
          controller: AbortController,
          wire: WireProvider | null,
          maxTokens: number = DEFAULT_MAX_TOKENS,
        ): Promise<{
          ok: boolean;
          response: Response | null;
          status: number;
          detail: string;
        }> => {
          try {
            // A handler key with an explicit provider goes to that provider's
            // real streaming endpoint, header and payload. Legacy keys keep the
            // plan's OpenAI-compatible transport.
            const request = wire
              ? buildWireRequest({
                  provider: wire,
                  key,
                  model,
                  system,
                  prompt,
                  images,
                  stream: true,
                  maxTokens,
                })
              : {
                  url,
                  headers: {
                    Authorization: `Bearer ${key}`,
                    "Content-Type": "application/json",
                  },
                  body: JSON.stringify({
                    model,
                    stream: true,
                    max_tokens: maxTokens,
                    messages: [
                      { role: "system", content: system },
                      { role: "user", content: userContent },
                    ],
                  }),
                };
            const response = await fetch(request.url, {
              method: "POST",
              signal: controller.signal,
              headers: request.headers,
              body: request.body,
            });

            if (response.ok && response.body) {
              return { ok: true, response, status: response.status, detail: "" };
            }

            // Read the failure body once: it is the only way to tell a rejected
            // key (Google's 400) from a retired model (404).
            const detail =
              response.status >= 400
                ? await response
                    .text()
                    .catch(() => "")
                    .then((text) => text.slice(0, 600))
                : "";
            return { ok: false, response: null, status: response.status, detail };
          } catch (error) {
            return {
              ok: false,
              response: null,
              status: 0,
              detail:
                error instanceof Error ? error.message : "network error",
            };
          }
        };

        // Plan (transport) → key → model. A refused credential (401/403, or
        // Google's 400 "API key not valid") retires that key immediately,
        // because it would refuse every model; any other failure advances the
        // model list, since a renamed or retired slug is what usually causes it.
        //
        // Harrington is concurrent: every assigned model is fired with the
        // active key at the same time, the first healthy reply wins, and the
        // rest are aborted so the owner is billed for one generation, not
        // several. All other options stay strictly sequential.
        keyLoop: for (const plan of usable) {
          lastOption = plan.option ?? undefined;
          for (const candidate of plan.keys) {
            if (candidate.label) lastKeyLabel = candidate.label;
            const wire = resolveWireForPlan(
              candidate.provider,
              candidate.key,
              plan.url,
            );
            const models = wire ? wireModels(wire, plan.models) : plan.models;
            if (wire) lastLabel = WIRE_PROVIDERS[wire].label;
            if (plan.concurrent) {
              const controllers = models.map(() => new AbortController());
              const listeners = controllers.map((child) => {
                const onAbort = () => child.abort();
                abort.signal.addEventListener("abort", onAbort);
                return onAbort;
              });
              let settled = 0;
              let decided = false;

              const winner = await new Promise<{
                response: Response;
                model: string;
              } | null>((resolve) => {
                models.forEach((model, index) => {
                  void (async () => {
                    const outcome = await sendAttempt(
                      plan.url,
                      candidate.key,
                      model,
                      controllers[index],
                      wire,
                    );
                    attempts += 1;
                    if (decided) return;
                    if (outcome.ok && outcome.response) {
                      decided = true;
                      controllers.forEach((child, childIndex) => {
                        if (childIndex !== index) child.abort();
                      });
                      resolve({ response: outcome.response, model });
                      return;
                    }
                    lastStatus = outcome.status;
                    lastDetail = wire
                      ? wireErrorReason(wire, outcome.detail)
                      : outcome.detail.replace(/\s+/g, " ").slice(0, 140);
                    recordHandlerOutcome(
                      plan.option,
                      candidate.keyId,
                      model,
                      false,
                      outcome.status,
                      outcome.detail,
                    );
                    settled += 1;
                    if (settled === models.length) {
                      decided = true;
                      resolve(null);
                    }
                  })();
                });
              });

              controllers.forEach((_child, index) =>
                abort.signal.removeEventListener("abort", listeners[index]),
              );

              if (winner) {
                upstream = winner.response;
                activeWire = wire;
                usedModel = winner.model;
                activeSpec = {
                  url: plan.url,
                  key: candidate.key,
                  model: winner.model,
                  wire,
                };
                recordHandlerOutcome(
                  plan.option,
                  candidate.keyId,
                  winner.model,
                  true,
                  200,
                  "",
                );
                break keyLoop;
              }
              // Every model failed on this key — advance to the next key.
              continue;
            }

            for (const model of models) {
              attempts += 1;
              let outcome = await sendAttempt(
                plan.url,
                candidate.key,
                model,
                abort,
                wire,
              );
              // The credential is healthy but the requested completion was too
              // long for its credit: retry the same model with a smaller cap
              // instead of reporting "insufficient credits" (HTTP 402).
              if (
                !outcome.ok &&
                outcome.status === 402 &&
                /afford|max_tokens|fewer tokens/i.test(outcome.detail)
              ) {
                outcome = await sendAttempt(
                  plan.url,
                  candidate.key,
                  model,
                  abort,
                  wire,
                  RETRY_MAX_TOKENS,
                );
              }

              if (outcome.ok && outcome.response) {
                upstream = outcome.response;
                activeWire = wire;
                usedModel = model;
                activeSpec = {
                  url: plan.url,
                  key: candidate.key,
                  model,
                  wire,
                };
                recordHandlerOutcome(
                  plan.option,
                  candidate.keyId,
                  model,
                  true,
                  200,
                  "",
                );
                break keyLoop;
              }

              lastStatus = outcome.status;
              lastDetail = wire
                ? wireErrorReason(wire, outcome.detail)
                : outcome.detail.replace(/\s+/g, " ").slice(0, 140);
              recordHandlerOutcome(
                plan.option,
                candidate.keyId,
                model,
                false,
                outcome.status,
                outcome.detail,
              );
              if (looksLikeKeyRejection(outcome.status, outcome.detail)) break;
              if (outcome.status === 402) break;
            }
          }
        }

        /** Log a failure for Master Controls. Never blocks the reply. */
        const logFailure = async (
          status: number,
          reason: string,
        ): Promise<void> => {
          await ctx
            .runMutation(internal.aiDiagnostics.record, {
              provider: lastLabel,
              status,
              reason,
              surface: "stream",
              ...(lastKeyLabel ? { keyLabel: lastKeyLabel } : {}),
              ...(lastOption ? { option: lastOption } : {}),
            })
            .catch(() => undefined);
        };

        if (!upstream?.body) {
          void attempts;
          await logFailure(lastStatus, lastDetail);
          send({ error: aiFailureDiagnostic(lastLabel, lastStatus, lastDetail) });
          return;
        }

        const reader = upstream.body.getReader();
        const decoder = new TextDecoder();
        let buffer = "";
        let text = "";

        try {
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

              type StreamFrame = {
                choices?: {
                  delta?: { content?: string };
                  message?: { content?: string };
                }[];
                error?: { message?: string };
              };
              let parsed: StreamFrame | null = null;
              try {
                parsed = JSON.parse(payload) as StreamFrame;
              } catch {
                // A keep-alive comment or a partial frame — skip it.
                continue;
              }
              if (!parsed) continue;

              if (parsed.error?.message) {
                // A terminal provider frame is a mid-stream failure: throw so
                // the buffered retry below can still save the turn.
                lastDetail = parsed.error.message.slice(0, 140);
                throw new Error(parsed.error.message);
              }

              const delta = activeWire
                ? extractWireDelta(activeWire, parsed)
                : (parsed.choices?.[0]?.delta?.content ??
                   parsed.choices?.[0]?.message?.content ??
                   "");

              if (delta) {
                text += delta;
                send({ delta });
              }
            }
          }

          void usedModel;
          // Clean stream: no model-name footer is appended to the reply text.
          send({ done: true, text });
        } catch (streamError) {
          // The stream dropped after the headers arrived (a proxy timeout, a
          // terminated upstream, a terminal error frame). Retry the exact
          // plan/key/model that answered as one buffered completion before the
          // writer ever sees an error.
          if (abort.signal.aborted) return;

          const fallback = activeSpec
            ? await bufferedCompletion(activeSpec)
            : { ok: false, text: "", status: lastStatus, detail: lastDetail };

          if (fallback.ok && fallback.text) {
            // `reset` tells the client to replace any partial text with the
            // recovered reply instead of appending to it.
            send({ done: true, text: fallback.text, reset: true });
            return;
          }

          const status = fallback.status || lastStatus;
          const detail =
            fallback.detail ||
            lastDetail ||
            (streamError instanceof Error
              ? streamError.message
              : "the stream ended early");
          await logFailure(status, detail);
          send({ error: aiFailureDiagnostic(lastLabel, status, detail) });
          return;
        }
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
