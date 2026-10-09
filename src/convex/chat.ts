import { getAuthUserId } from "@convex-dev/auth/server";
import { ConvexError, v } from "convex/values";
import { internal } from "./_generated/api";
import { action, ActionCtx } from "./_generated/server";

/**
 * Server-side AI proxy.
 *
 * The two chatbot panels used to carry their OpenRouter keys as string
 * literals in `src/components/archive/Chatbots.tsx`. Anything in a client
 * component is shipped to every visitor in the JS bundle, so those keys were
 * readable by anyone with devtools — a full credential leak on the owner's
 * paid account. They now live only in the Convex deployment environment
 * (`ARCHIVE_AI_OPENROUTER_KEY`, `HENDERSON_AI_OPENROUTER_KEY`) and the model
 * call happens here.
 *
 * Guarantees this file keeps:
 *   - No key is ever returned to a caller, in any shape, under any argument.
 *   - A caller must have a session (anonymous guest sessions count) so the
 *     action is not an unauthenticated open proxy.
 *   - Input is length-capped before it reaches the provider.
 *   - The provider's response body is not echoed back verbatim; only a short
 *     status is surfaced, so a provider error cannot reflect request headers.
 */

const OPENROUTER_ENDPOINT = "https://openrouter.ai/api/v1/chat/completions";
const MODEL = "openai/gpt-4o-mini";
const MAX_TEXT_CHARS = 4000;
const MAX_ROLE_CHARS = 300;

const BOTS = {
  Archive_ai: {
    envKey: "ARCHIVE_AI_OPENROUTER_KEY",
    persona: (role: string) =>
      `You are Archive AI, ${role}. Answer in character and stay concise.`,
  },
  Henderson: {
    envKey: "HENDERSON_AI_OPENROUTER_KEY",
    persona: (role: string) =>
      `You are Henderson AI, ${role}. Answer in character and stay concise.`,
  },
} as const;

const BOT_IDS = ["Archive_ai", "Henderson"] as const;
type BotId = (typeof BOT_IDS)[number];

function envKey(name: string): string | undefined {
  const value = process.env[name];
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

/**
 * Resolve the key for a bot, server-side only.
 *
 * Order: the bot's own deployment env var, then the system-wide key the
 * Master Owner saved from Settings → Owner Controls (read through an internal
 * query, so it is never exposed as a public function). `null` means the
 * provider call must be refused rather than attempted with an empty bearer.
 */
async function resolveBotKey(
  ctx: ActionCtx,
  bot: BotId,
): Promise<string | null> {
  const fromEnv = envKey(BOTS[bot].envKey);
  if (fromEnv) return fromEnv;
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

    const key = await resolveBotKey(ctx, bot);
    if (!key) {
      throw new ConvexError(
        "No AI key is configured for this assistant yet.",
      );
    }

    let response: Response;
    try {
      response = await fetch(OPENROUTER_ENDPOINT, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${key}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          model: MODEL,
          messages: [
            { role: "system", content: BOTS[bot].persona(personaRole) },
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
      // Deliberately not echoing the provider body: it can quote the request.
      throw new ConvexError(
        `The AI provider rejected the request (HTTP ${response.status}).`,
      );
    }

    const data = (await response.json()) as {
      choices?: { message?: { content?: string } }[];
    };
    const reply = data.choices?.[0]?.message?.content?.trim();
    if (!reply) throw new ConvexError("The assistant returned an empty reply.");

    return { text: reply };
  },
});
