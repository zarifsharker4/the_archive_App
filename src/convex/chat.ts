import { getAuthUserId } from "@convex-dev/auth/server";
import { ConvexError, v } from "convex/values";
import { internal } from "./_generated/api";
import { action, ActionCtx } from "./_generated/server";
import {
  PROVIDERS,
  looksLikeKeyRejection,
  providerChain,
  resolveProviderKey,
  sanitizeKey,
  type Provider,
} from "./aiProviders";
import { aiFailureMessage, keyCandidates } from "./aiKeys";
import { keysForOption } from "./aiHandlerConfig";
import type { HandlerOption } from "../lib/api-handler-meta";

/**
 * Server-side AI proxy — the buffered half of AI Studio.
 *
 * The two chatbot panels used to carry their OpenRouter keys as string
 * literals in `src/components/archive/Chatbots.tsx`. Anything in a client
 * component ships to every visitor in the JS bundle, so those keys were
 * readable by anyone with devtools — a full credential leak on the owner's paid
 * account. They now live only in the Convex deployment environment
 * (`ARCHIVE_AI_OPENROUTER_KEY`, `HENDERSON_AI_OPENROUTER_KEY`) and the model
 * call happens here.
 *
 * `Chatbots.tsx` streams through `/ai/stream` first and only lands here when
 * the streaming transport is unavailable, so this action must be the *same*
 * request the stream would have made. It therefore shares `aiStudio.ts`'s
 * provider table verbatim — one URL, one key resolution, one model list, one
 * `sanitizeKey` — instead of keeping a second, drifting copy. That copy is what
 * broke Henderson AI:
 *
 *   - it hard-coded a single model, so a retired slug was a hard failure with
 *     no fallback;
 *   - it trimmed keys but never stripped the surrounding quotes, internal
 *     whitespace or a copied `Bearer ` prefix the deployment's keys carry, and
 *     a key with a newline in it makes `fetch` reject the `Authorization`
 *     header outright;
 *   - only `response.ok` was guarded, so a provider answering 200 with a
 *     non-JSON body threw a raw `SyntaxError`. A bare exception in an action is
 *     redacted to the client as the opaque "Server Error / Called by client" —
 *     exactly the crash reported against Henderson AI.
 *
 * Guarantees this file keeps:
 *   - No key is ever returned to a caller, in any shape, under any argument.
 *   - A caller must have a session (anonymous guest sessions count) so the
 *     action is not an unauthenticated open proxy.
 *   - Input is length-capped before it reaches the provider.
 *   - The provider's response body is not echoed back verbatim; only a short
 *     status is surfaced, so a provider error cannot reflect request headers.
 *   - Every failure path throws a `ConvexError`, so the panel always shows a
 *     readable reason instead of a generic server error.
 */

const MAX_TEXT_CHARS = 4000;
const MAX_ROLE_CHARS = 300;

/**
 * Fixed persona for Archive AI, enforced here on the server so the client's
 * role string can never loosen it: Archive AI is exclusively an expert on
 * The Archive PWA (features, modules, architecture, files) and must redirect
 * unrelated questions back to app functionality instead of answering them as a
 * generic assistant.
 */
export const ARCHIVE_APP_CONTEXT =
  "You are Archive AI, the built-in assistant for The Archive PWA. You are an " +
  "expert on The Archive only: its features, modules, architecture, routes and " +
  "files (drops and The Grid, the Reserve, DMs, Forums & Community, the " +
  "Ghost/Nina project, the PIN & security hub, themes, Cerebro Studio, " +
  "backups and Owner purge rules). For any question outside The Archive — " +
  "general knowledge, homework, coding, current events, opinions — do not " +
  "answer as a generic assistant. Instead state briefly that you are The " +
  "Archive app's assistant and redirect the user to what The Archive can do " +
  "for them. Stay concise and concrete.";

/** Panel id → the provider it is wired to in the shared table. */
const BOTS = {
  Archive_ai: {
    provider: "archive",
    label: "Archive AI",
    system: ARCHIVE_APP_CONTEXT,
  },
  Henderson: { provider: "henderson", label: "Henderson AI" },
} as const satisfies Record<
  string,
  { provider: Provider; label: string; system?: string }
>;

/**
 * The transports and keys one assistant request may attempt, most-preferred
 * first. Server-side only — no key ever leaves this action.
 *
 * Each plan is one transport: the assistant's own endpoint first, then its
 * `fallback` (see `./aiProviders`). Within a plan the keys are ordered by
 * `keyCandidates`: the caller's own saved key (an explicit replacement), then
 * the dedicated deployment key, then the Dungeon Master's saved system key — the
 * latter read through an internal query so it is never a public function.
 *
 * An empty list means the call must be refused rather than attempted with an
 * empty bearer token.
 */
async function resolvePlans(ctx: ActionCtx, provider: Provider) {
  let personal: Partial<Record<Provider, string>> = {};
  const userId = await getAuthUserId(ctx);
  if (userId) {
    personal = await ctx.runQuery(internal.aiUserKeys.keysForUser, {
      subject: String(userId),
    });
  }

  let masterKey: string | null = null;
  if (providerChain(provider).some((p) => PROVIDERS[p].allowMasterFallback)) {
    const saved = await ctx.runQuery(internal.masterApiKey.readSystemKey, {});
    masterKey = saved ? sanitizeKey(saved) || null : null;
  }

  const handlerConfig = await ctx
    .runQuery(internal.aiApiHandler.readHandlerConfigInternal, {})
    .catch(() => null);

  /** This provider is also an API Handler option (Archive AI / Henderson AI). */
  const handlerOptionFor: Partial<Record<Provider, HandlerOption>> = {
    archive: "archive",
    henderson: "henderson",
  };

  return providerChain(provider)
    .map((p) => {
      const option = handlerOptionFor[p];
      const poolKeys =
        option && handlerConfig
          ? keysForOption(option, handlerConfig[option]).map((entry) => ({
              key: entry.key,
              source: "handler" as const,
            }))
          : [];
      const systemKeys = handlerConfig
        ? keysForOption("system", handlerConfig.system).map((entry) => ({
            key: entry.key,
            source: "handler" as const,
          }))
        : [];
      const seen = new Set<string>();
      return {
        url: PROVIDERS[p].url,
        models: PROVIDERS[p].models,
        keys: [
          ...poolKeys,
          ...systemKeys,
          ...keyCandidates(
            resolveProviderKey(p),
            PROVIDERS[p].allowMasterFallback ? masterKey : null,
            personal[p],
          ),
        ].filter((candidate) => {
          if (seen.has(candidate.key)) return false;
          seen.add(candidate.key);
          return true;
        }),
      };
    })
    .filter((plan) => plan.keys.length > 0);
}

export const send = action({
  args: {
    bot: v.union(v.literal("Archive_ai"), v.literal("Henderson")),
    text: v.string(),
    role: v.string(),
  },
  handler: async (
    ctx,
    { bot, text, role },
  ): Promise<{ text: string; model: string }> => {
    const userId = await getAuthUserId(ctx);
    if (!userId) {
      throw new ConvexError("Sign in to use the AI assistants.");
    }

    // The shared pool is the system-wide default: seed it if this is the first
    // request on a fresh deployment.
    await ctx
      .runMutation(internal.aiPool.ensureSeeded, {})
      .catch(() => undefined);

    const prompt = text.trim();
    if (!prompt) throw new ConvexError("Type a message first.");
    if (prompt.length > MAX_TEXT_CHARS) {
      throw new ConvexError(`Message too long (max ${MAX_TEXT_CHARS} chars).`);
    }
    const personaRole = role.trim().slice(0, MAX_ROLE_CHARS);

    // Widened to the documented shape on purpose: `BOTS[bot]` is the union of
    // the two panels' literal types, and the Henderson literal has no `system`,
    // so reading `config.system` below would not typecheck even though the
    // fallback handles its absence.
    const config: { provider: Provider; label: string; system?: string } =
      BOTS[bot];
    const provider = PROVIDERS[config.provider];

    const plans = await resolvePlans(ctx, config.provider);
    if (plans.length === 0) {
      throw new ConvexError(
        "No AI key is configured for this assistant yet. The Dungeon Master can " +
          "bind one on the deployment, or you can paste your own key in API " +
          "Integrations → My AI keys.",
      );
    }

    const system =
      config.system ??
      `You are ${config.label}, ${personaRole}. Answer in character and stay concise.`;

    // Same escalation as the streaming endpoint: a provider 404/400s on an
    // unknown model, so the first slug that answers wins and a retried model
    // never leaves the panel dead. A key the provider refuses outright
    // (401/403/402) moves straight to the next candidate key, because it would
    // refuse every model — that is the difference between a stale deployment key
    // and the Dungeon Master's saved one.
    let lastStatus = 0;
    let attempts = 0;
    let lastSource: "personal" | "deployment" | "master" | "handler" =
      "deployment";
    for (const plan of plans) {
      for (const candidate of plan.keys) {
        for (const model of plan.models) {
          attempts += 1;
          let response: Response;
          try {
            response = await fetch(plan.url, {
              method: "POST",
              headers: {
                Authorization: `Bearer ${candidate.key}`,
                "Content-Type": "application/json",
              },
              body: JSON.stringify({
                model,
                messages: [
                  { role: "system", content: system },
                  { role: "user", content: prompt },
                ],
              }),
            });
          } catch {
            throw new ConvexError(
              "Could not reach the AI provider. Check the connection and try again.",
            );
          }

          if (!response.ok) {
            lastStatus = response.status;
            lastSource = candidate.source;
            // Read the failure body once (which also releases the socket): Google
            // reports an invalid key as a 400 "API key not valid", and treating
            // that as a model problem burned one request per model before giving
            // up, while surfacing it as "HTTP 400" instead of "key rejected".
            const detail = await response
              .text()
              .catch(() => "")
              .then((text) => text.slice(0, 600));
            if (looksLikeKeyRejection(response.status, detail)) break;
            if (response.status === 402) break;
            continue;
          }

          // A 200 with a non-JSON body must not become an unhandled `SyntaxError`
          // (which the client only ever sees as "Server Error / Called by client").
          let data: {
            choices?: { message?: { content?: string } }[];
            error?: { message?: string };
          };
          try {
            data = (await response.json()) as typeof data;
          } catch {
            lastStatus = response.status;
            continue;
          }

          const reply = data.choices?.[0]?.message?.content?.trim();
          // Every assistant reply names the exact model that produced it, so a
          // member never has to guess which key/model answered. The model slug
          // is the one actually sent to the provider in this iteration.
          if (reply) {
            return {
              text: `${reply}\n\n— Responded as model: ${model}`,
              model,
            };
          }

          // An empty completion with no error field: try the next model rather than
          // failing the whole request.
          if (data.error?.message) lastStatus = 502;
        }
      }
    }

    throw new ConvexError(
      aiFailureMessage(lastStatus, attempts, provider.models.length, {
        personal: lastSource === "personal",
      }),
    );
  },
});
