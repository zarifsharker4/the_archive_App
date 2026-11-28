import { httpRouter } from "convex/server";
import { internal } from "./_generated/api";
import { httpAction } from "./_generated/server";
import { streamAi, streamPreflight } from "./aiStudio";
import { gameMove, gameMovePreflight } from "./game404";
import { auth } from "./auth";

const http = httpRouter();

auth.addHttpRoutes(http);

/**
 * AI Studio streaming endpoint (Server-Sent Events).
 *
 * Registered here rather than as a Convex action because only HTTP actions can
 * return a `ReadableStream` body — that is what lets Cerebro Studio render
 * tokens as they are generated instead of waiting for the whole reply.
 */
http.route({
  path: "/ai/stream",
  method: "OPTIONS",
  handler: streamPreflight,
});

http.route({
  path: "/ai/stream",
  method: "POST",
  handler: streamAi,
});

/**
 * 404 Game opponent endpoint.
 *
 * The 404 page is public, so this route is anonymous on purpose: it spends the
 * 404 Game key (or the System-Wide fallback) and never returns a credential.
 * The board is validated server-side and the local tactician answers when the
 * provider does not.
 */
http.route({
  path: "/ai/game-404",
  method: "OPTIONS",
  handler: gameMovePreflight,
});

http.route({
  path: "/ai/game-404",
  method: "POST",
  handler: gameMove,
});

/**
 * DISCORD → VECNA CHAT BRIDGE.
 *
 * Discord webhooks are write-only, so a relay (a bot that watches the channel,
 * or any automation) posts each owner message here; Vecna answers through the
 * `vecna` webhook and stores the turn in `vecnaChat`. The endpoint is guarded by
 * the bridge token shown in Master Controls → Vecna; without a matching token
 * it answers 401 and spends nothing. Operational text is refused by Vecna and
 * handed back to the in-app per-action OK gate.
 */
const DISCORD_BRIDGE_CORS: Record<string, string> = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, X-Vecna-Token",
  "Cache-Control": "no-store",
};

function bridgeJson(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", ...DISCORD_BRIDGE_CORS },
  });
}

/** Length-checked constant-time string comparison. */
function safeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let index = 0; index < a.length; index += 1) {
    diff |= a.charCodeAt(index) ^ b.charCodeAt(index);
  }
  return diff === 0;
}

http.route({
  path: "/discord/vecna",
  method: "OPTIONS",
  handler: httpAction(async () => new Response(null, {
    status: 204,
    headers: DISCORD_BRIDGE_CORS,
  })),
});

http.route({
  path: "/discord/vecna",
  method: "POST",
  handler: httpAction(async (ctx, request) => {
    const expected = (await ctx.runQuery(
      internal.vecna.bridgeTokenInternal,
      {},
    )) as string | null;
    if (!expected) {
      return bridgeJson(
        {
          ok: false,
          error:
            "The Discord bridge is not enabled. Open The Archive → Master Controls → Vecna and create the bridge key first.",
        },
        503,
      );
    }

    let payload: Record<string, unknown> = {};
    try {
      const parsed = (await request.json()) as unknown;
      if (parsed && typeof parsed === "object") {
        payload = parsed as Record<string, unknown>;
      }
    } catch {
      payload = {};
    }

    const url = new URL(request.url);
    const supplied =
      request.headers.get("x-vecna-token") ??
      (typeof payload.token === "string" ? payload.token : "") ??
      url.searchParams.get("token") ??
      "";

    if (!safeEqual(supplied.trim(), expected)) {
      return bridgeJson({ ok: false, error: "Unauthorized bridge token." }, 401);
    }

    const content = String(
      payload.content ?? payload.message ?? payload.text ?? "",
    ).trim();
    if (!content) {
      return bridgeJson(
        { ok: false, error: "Send a JSON body with a non-empty `content` field." },
        400,
      );
    }

    // An optional Discord message id makes this route safe to run beside the
    // built-in polling listener (or an external relay): a message that has
    // already been answered is acknowledged instead of answered twice.
    const messageId =
      typeof payload.messageId === "string"
        ? payload.messageId
        : typeof payload.id === "string"
          ? payload.id
          : undefined;

    try {
      const result = (await ctx.runAction(
        internal.discordBridge.discordInboundGuarded,
        {
          text: content.slice(0, 1000),
          ...(messageId ? { messageId } : {}),
        },
      )) as { reply: string; delivered: boolean; operational: boolean };
      return bridgeJson({ ok: true, ...result });
    } catch (error) {
      return bridgeJson(
        {
          ok: false,
          error:
            error instanceof Error
              ? error.message
              : "Vecna could not answer that message.",
        },
        502,
      );
    }
  }),
});

export default http;
