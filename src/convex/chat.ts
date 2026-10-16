import { getAuthUserId } from "@convex-dev/auth/server";
import { ConvexError, v } from "convex/values";
import { internal } from "./_generated/api";
import { action, ActionCtx } from "./_generated/server";
import { PROVIDERS, resolveProviderKey, type Provider } from "./aiStudio";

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
const ARCHIVE_SYSTEM =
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
    system: ARCHIVE_SYSTEM,
  },
  Henderson: { provider: "henderson", label: "Henderson AI" },
} as const satisfies Record<
  string,
  { provider: Provider; label: string; system?: string }
>;

/**
 * Resolve the key for a provider, server-side only.
 *
 * Order: the provider's own deployment env vars (through the shared, sanitised
 * resolver), then the system-wide key the Master Owner saved from Settings →
 * Owner Controls, read through an internal query so it is never exposed as a
 * public function. `null` means the call must be refused rather than attempted
 * with an empty bearer.
 */
async function resolveKey(ctx: ActionCtx, provider: Provider): Promise<string | null> {
  const fromEnv = resolveProviderKey(provider);
  if (fromEnv) return fromEnv;
  if (!PROVIDERS[provider].allowMasterFallback) return null;
  return await ctx.runQuery(internal.masterApiKey.readSystemKey, {});
}

export const send = action({
  args: {
    bot: v.union(v.literal("Archive_ai"), v.literal("Henderson")),
    text: v.string(),
    role: v.string(),
  },
  handler: async (ctx, { bot, text, role }) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) {
      throw new ConvexError("Sign in to use the AI assistants.");
    }

    const prompt = text.trim();
    if (!prompt) throw new ConvexError("Type a message first.");
    if (prompt.length > MAX_TEXT_CHARS) {
      throw new ConvexError(`Message too long (max ${MAX_TEXT_CHARS} chars).`);
    }
    const personaRole = role.trim().slice(0, MAX_ROLE_CHARS);

    const config = BOTS[bot];
    const provider = PROVIDERS[config.provider];

    const key = await resolveKey(ctx, config.provider);
    if (!key) {
      throw new ConvexError(
        "No AI key is configured for this assistant yet.",
      );
    }

    const system =
      config.system ??
      `You are ${config.label}, ${personaRole}. Answer in character and stay concise.`;

    // Same escalation as the streaming endpoint: a provider 404/400s on an
    // unknown model, so the first slug that answers wins and a retried model
    // never leaves the panel dead.
    let lastStatus = 0;
    for (const model of provider.models) {
      let response: Response;
      try {
        response = await fetch(provider.url, {
          method: "POST",
          headers: {
            Authorization: `Bearer ${key}`,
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
        // Release the socket before the next attempt.
        await response.body?.cancel().catch(() => undefined);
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
      if (reply) return { text: reply };

      // An empty completion with no error field: try the next model rather than
      // failing the whole request.
      if (data.error?.message) lastStatus = 502;
    }

    throw new ConvexError(
      lastStatus === 401 || lastStatus === 403
        ? "The AI provider rejected the configured key."
        : lastStatus === 429
          ? "The AI provider is rate limiting right now. Try again shortly."
          : lastStatus
            ? `The AI provider rejected the request (HTTP ${lastStatus}).`
            : "The assistant returned an empty reply.",
    );
  },
});
