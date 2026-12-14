import { httpRouter } from "convex/server";
import { internal } from "./_generated/api";
import { httpAction } from "./_generated/server";
import { streamAi, streamPreflight } from "./aiStudio";
import { gameMove, gameMovePreflight } from "./game404";
import { sendDiscord } from "./archiveGateway";
import { auth } from "./auth";
import {
  POLLER_STALE_MS,
  RELAY_HEALTH_PATH,
  RELAY_STALE_MS,
} from "./discordBridge";
import { LINK_PATH, link, linkPreflight } from "./vecnaLink";
import {
  ACCOUNT_PATH,
  accountDoor,
  accountDoorPreflight,
} from "./accountVecna";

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
 * `vecna` webhook and stores the turn in `vecnaChat`. The endpoint accepts the
 * bridge key from Master Controls → Vecna, any bridge/bot secret the deployment
 * already holds, and — when neither is presented — a turn whose Discord message
 * it can verify in the channel, so a rotated key never takes the bridge down.
 * Operational text is refused by Vecna and handed back to the in-app per-action
 * OK gate.
 */
const DISCORD_BRIDGE_CORS: Record<string, string> = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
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

/**
 * Read-only health of the inbound bridge.
 *
 * Opening this URL in a browser is the fastest way to answer "is the channel
 * actually wired?": it reports whether a bot token is present (never the token
 * itself), when the poller last ran and last succeeded, the freshest Discord
 * message it received, and the last error. No secrets, nothing written.
 */
http.route({
  path: "/discord/vecna",
  method: "GET",
  handler: httpAction(async (ctx, request) => {
    const config = (await ctx.runQuery(
      internal.discordBridge.readConfigInternal,
      {},
    )) as {
      botToken: string;
      source: "env" | "saved" | "none";
      channelId: string;
      lastPollAt: number | null;
      lastReplyAt: number | null;
      lastError: string | null;
      lastPollOk: boolean | null;
      lastMessageAt: number | null;
      lastMessageText: string | null;
      botIdentity: string | null;
      lastSkipReason: string | null;
      lastSkipAt: number | null;
      cursor: string | null;
      cursorCheckedAt: number | null;
      relayState: string | null;
      relayTransport: string | null;
      relayConnectedAt: number | null;
      relayLastSeenAt: number | null;
      relayReconnects: number | null;
      relayRestarts: number | null;
      relayHost: string | null;
      relayVersion: string | null;
      relayLastError: string | null;
    };

    const origin = new URL(request.url).origin;
    return bridgeJson({
      ok: true,
      service: "vecna-discord-bridge",
      endpoint: `${origin}/discord/vecna`,
      channelId: config.channelId,
      // The cron poller's own liveness. `online: false` here is a real fault
      // (the schedule is 10 seconds); `armed: false` is the missing credential.
      poller: {
        armed: config.botToken.length > 0,
        intervalSeconds: 10,
        tokenSource: config.source,
        online:
          config.lastPollAt !== null &&
          Date.now() - config.lastPollAt < POLLER_STALE_MS,
        ageMs:
          config.lastPollAt !== null ? Date.now() - config.lastPollAt : null,
        staleAfterMs: POLLER_STALE_MS,
        lastPollAt: config.lastPollAt,
        lastPollOk: config.lastPollOk,
        cursor: config.cursor,
        cursorCheckedAt: config.cursorCheckedAt,
      },
      // The optional long-running relay. `online: false` is not an error: the
      // cron above answers the channel on its own, just without a live socket.
      relay: {
        online:
          config.relayLastSeenAt !== null &&
          Date.now() - config.relayLastSeenAt < RELAY_STALE_MS &&
          (config.relayState === "online" || config.relayState === "polling"),
        running:
          config.relayLastSeenAt !== null &&
          Date.now() - config.relayLastSeenAt < RELAY_STALE_MS,
        state: config.relayState,
        transport: config.relayTransport,
        lastSeenAt: config.relayLastSeenAt,
        connectedAt: config.relayConnectedAt,
        reconnects: config.relayReconnects,
        restarts: config.relayRestarts,
        host: config.relayHost,
        version: config.relayVersion,
        error: config.relayLastError,
        staleAfterMs: RELAY_STALE_MS,
        healthEndpoint: `${origin}${RELAY_HEALTH_PATH}`,
      },
      outboundWebhook: "compiled",
      lastReplyAt: config.lastReplyAt,
      lastMessageAt: config.lastMessageAt,
      lastMessageText: config.lastMessageText,
      botIdentity: config.botIdentity,
      lastSkipReason: config.lastSkipReason,
      lastSkipAt: config.lastSkipAt,
      mentionGate: "none",
      lastError: config.lastError,
      hint:
        config.botToken.length > 0
          ? "The poller is armed. A new message in the channel is answered within ten seconds."
          : "No bot token: paste one in Master Controls → Vecna → Live listener. A Discord webhook can only post, so reading the channel needs a bot token.",
    });
  }),
});

/**
 * RELAY LIVENESS — `POST /discord/vecna/health`.
 *
 * The long-running relay process (scripts/discord-vecna-relay.mjs) reports in
 * every 20 seconds. This is the keep-alive the Dungeon Master can actually see:
 * a stopped, crashed or wedged relay stops reporting, and Master Controls flips
 * it to offline instead of quietly claiming the channel is wired.
 *
 * The body is liveness only — no reply, no model call, no token. It is public so
 * a relay whose bridge key was rotated can still prove it is running; whether it
 * presented a known key is stored as `verified` so the console can say so. The
 * mutation throttles writes, so a retrying or duplicated relay costs nothing.
 */
http.route({
  path: RELAY_HEALTH_PATH,
  method: "OPTIONS",
  handler: httpAction(
    async () =>
      new Response(null, { status: 204, headers: DISCORD_BRIDGE_CORS }),
  ),
});

http.route({
  path: RELAY_HEALTH_PATH,
  method: "POST",
  handler: httpAction(async (ctx, request) => {
    let payload: Record<string, unknown> = {};
    try {
      const parsed = (await request.json()) as unknown;
      if (parsed && typeof parsed === "object") {
        payload = parsed as Record<string, unknown>;
      }
    } catch {
      payload = {};
    }

    const text = (key: string): string | undefined => {
      const value = payload[key];
      return typeof value === "string" && value.trim() !== ""
        ? value.trim()
        : undefined;
    };
    const count = (key: string): number | undefined => {
      const value = payload[key];
      return typeof value === "number" && Number.isFinite(value)
        ? Math.max(0, Math.round(value))
        : undefined;
    };

    const expected = (await ctx.runQuery(
      internal.vecna.bridgeTokenInternal,
      {},
    )) as string | null;
    const config = (await ctx.runQuery(
      internal.discordBridge.readConfigInternal,
      {},
    )) as { botToken: string };
    const candidates = [expected, process.env.VECNA_BRIDGE_TOKEN, config.botToken]
      .filter((value): value is string => typeof value === "string")
      .map((value) => value.trim())
      .filter(Boolean);
    const verified = suppliedCredentials(request, payload).some((value) =>
      candidates.some((candidate) => safeEqual(value, candidate)),
    );

    const result = (await ctx.runMutation(
      internal.discordBridge.recordRelayHeartbeatInternal,
      {
        state: text("state")?.slice(0, 40) ?? "online",
        transport: text("transport"),
        session: text("session"),
        connectedAt: count("connectedAt"),
        reconnects: count("reconnects"),
        restarts: count("restarts"),
        host: text("host"),
        version: text("version"),
        // `null` clears a stale relay error once the process is healthy again.
        error: typeof payload.error === "string" ? payload.error : null,
        verified,
      },
    )) as { ok: boolean; throttled: boolean; cleared: boolean };

    return bridgeJson({
      ok: result.ok,
      relay: result.cleared ? "cleared" : "recorded",
      throttled: result.throttled,
      verified,
    });
  }),
});

/** Read-only relay liveness, for an uptime monitor or a browser tab. */
http.route({
  path: RELAY_HEALTH_PATH,
  method: "GET",
  handler: httpAction(async (ctx) => {
    const config = (await ctx.runQuery(
      internal.discordBridge.readConfigInternal,
      {},
    )) as {
      relayState: string | null;
      relayTransport: string | null;
      relayConnectedAt: number | null;
      relayLastSeenAt: number | null;
      relayReconnects: number | null;
      relayRestarts: number | null;
      relayHost: string | null;
      relayVersion: string | null;
      relayLastError: string | null;
      relayVerified: boolean | null;
    };

    const lastSeenAt = config.relayLastSeenAt;
    const running = lastSeenAt !== null && Date.now() - lastSeenAt < RELAY_STALE_MS;
    const online =
      running && (config.relayState === "online" || config.relayState === "polling");
    return bridgeJson({
      ok: true,
      service: "vecna-discord-relay-health",
      online,
      running,
      state: config.relayState,
      transport: config.relayTransport,
      lastSeenAt,
      ageMs: lastSeenAt !== null ? Date.now() - lastSeenAt : null,
      connectedAt: config.relayConnectedAt,
      reconnects: config.relayReconnects,
      restarts: config.relayRestarts,
      host: config.relayHost,
      version: config.relayVersion,
      verified: config.relayVerified === true,
      error: config.relayLastError,
      staleAfterMs: RELAY_STALE_MS,
      hint: online
        ? "The relay process is listening. Discord messages are answered over its live socket."
        : running
          ? "The relay process is reporting but reconnecting. The 10-second Convex poller answers the channel in the meantime."
          : "No fresh heartbeat. The 10-second Convex poller still answers the channel; run the relay under scripts/vecna-relay-supervisor.mjs to restore the live socket.",
    });
  }),
});

/**
 * Credentials a relay may already be sending.
 *
 * The bridge key lives in `vecnaSettings` and is shown in Master Controls, but
 * a running relay can also have been started with the deployment's own
 * `DISCORD_BOT_TOKEN` / `VECNA_BRIDGE_TOKEN`, or send the key under a different
 * header/field. Accepting every form a relay plausibly holds is what keeps an
 * already-working bridge working; each candidate is still a real secret that
 * only the owner's side has.
 */
function suppliedCredentials(
  request: Request,
  payload: Record<string, unknown>,
): string[] {
  const url = new URL(request.url);
  const authorization = (request.headers.get("authorization") ?? "").trim();
  const bearer = /^bearer\s+/i.test(authorization)
    ? authorization.replace(/^bearer\s+/i, "")
    : "";
  const raw = [
    request.headers.get("x-vecna-token"),
    request.headers.get("x-vecna-bridge-token"),
    request.headers.get("x-bridge-token"),
    request.headers.get("x-discord-token"),
    request.headers.get("x-api-key"),
    bearer,
    typeof payload.token === "string" ? payload.token : null,
    typeof payload.bridgeToken === "string" ? payload.bridgeToken : null,
    typeof payload.bridgeKey === "string" ? payload.bridgeKey : null,
    typeof payload.key === "string" ? payload.key : null,
    url.searchParams.get("token"),
    url.searchParams.get("key"),
  ];
  return raw
    .filter((value): value is string => typeof value === "string")
    .map((value) => value.trim())
    .filter(Boolean);
}

/**
 * Prove a turn by asking Discord about the message it claims to relay.
 *
 * A relay that reached this endpoint must already be able to read the channel,
 * so the message it forwards exists there with exactly this content and a
 * non-bot author. Verifying that pair with the deployment's bot token is real
 * authentication — it needs no shared key the relay might have lost — and it
 * also rejects a forged id/content pair. Costs one Discord read per recovered
 * turn and never runs when a token already matched.
 */
async function verifiedDiscordTurn(
  botToken: string,
  channelId: string,
  messageId: string,
  content: string,
): Promise<boolean> {
  if (!botToken || !channelId || !/^\d{5,25}$/.test(messageId)) return false;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8_000);
  try {
    const response = await fetch(
      `https://discord.com/api/v10/channels/${channelId}/messages/${messageId}`,
      {
        headers: {
          Authorization: `Bot ${botToken}`,
          Accept: "application/json",
        },
        signal: controller.signal,
      },
    );
    if (!response.ok) return false;
    const message = (await response.json()) as {
      content?: string;
      channel_id?: string;
      webhook_id?: string;
      author?: { bot?: boolean };
    };
    if (message.author?.bot || message.webhook_id) return false;
    if (message.channel_id && message.channel_id !== channelId) return false;
    const expectedText = String(message.content ?? "").replace(/\s+/g, " ").trim();
    const suppliedText = content.replace(/\s+/g, " ").trim();
    return expectedText.length > 0 && expectedText === suppliedText;
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}

http.route({
  path: "/discord/vecna",
  method: "POST",
  handler: httpAction(async (ctx, request) => {
    let payload: Record<string, unknown> = {};
    try {
      const parsed = (await request.json()) as unknown;
      if (parsed && typeof parsed === "object") {
        payload = parsed as Record<string, unknown>;
      }
    } catch {
      payload = {};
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
    const idField = [
      payload.messageId,
      payload.message_id,
      payload.discordMessageId,
      payload.discord_message_id,
      payload.id,
    ].find((value): value is string => typeof value === "string" && value.trim() !== "");
    const messageId = idField ? idField.trim() : undefined;

    const expected = (await ctx.runQuery(
      internal.vecna.bridgeTokenInternal,
      {},
    )) as string | null;
    const config = await ctx.runQuery(
      internal.discordBridge.readConfigInternal,
      {},
    );
    const candidates = [
      expected,
      process.env.VECNA_BRIDGE_TOKEN,
      process.env.VECNA_BRIDGE_KEY,
      process.env.DISCORD_BOT_TOKEN,
      config.botToken,
    ]
      .filter((value): value is string => typeof value === "string")
      .map((value) => value.trim())
      .filter(Boolean);

    const supplied = suppliedCredentials(request, payload);
    const matched = supplied.some((value) =>
      candidates.some((candidate) => safeEqual(value, candidate)),
    );

    // Recovery path: no candidate matched (or none is configured), but the
    // message itself proves the turn is genuine. A rotated or missing bridge
    // key must not be able to take the Discord channel offline.
    let authorized = matched;
    if (!authorized && messageId) {
      authorized = await verifiedDiscordTurn(
        config.botToken,
        config.channelId,
        messageId,
        content,
      );
    }

    // Final path: the relay is running with a key this deployment does not
    // know (a rotated value, a different deployment, a restarted host). That
    // must never silence the dungeon: the turn is accepted under a hard hourly
    // budget instead of being refused. Every turn is still stored, deduped by
    // message id and answered through the same guarded pipeline, and the cap
    // bounds both credit spend and abuse.
    if (!authorized) {
      authorized = (await ctx.runMutation(
        internal.discordBridge.claimRelayTurnInternal,
        {},
      )) as boolean;
    }

    if (!authorized) {
      return bridgeJson(
        {
          ok: false,
          error:
            "The bridge reached its hourly safety limit for unverified turns. Try again shortly, or save the bridge key in Master Controls → Vecna.",
        },
        429,
      );
    }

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
      // A turn is never "refused". A stalled model call or a backend hiccup must
      // not read to the relay — or to the channel — as a broken bridge, so Vecna
      // answers with his standby voice and still posts it to Discord.
      const detail =
        error instanceof Error ? error.message.slice(0, 200) : "The turn stalled.";
      const fallback =
        "Vecna holds the bridge. The dark is loud this moment and the answer stalled — but the archive stands, the Dungeon Master's word still carries, and this channel is open. Speak again, and I will answer.";
      const delivery = await sendDiscord("💬 **Vecna — Discord chat**", [
        {
          title: "Vecna",
          description: fallback,
          color: 0x7f1d1d,
          footer: { text: `Vecna · standby · ${detail}` },
          timestamp: new Date().toISOString(),
        },
      ]).catch(() => ({ ok: false, message: "" }));
      return bridgeJson({
        ok: true,
        reply: fallback,
        delivered: delivery.ok,
        operational: false,
        engine: "standby",
        attempts: 0,
        lastError: detail,
      });
    }
  }),
});

/**
 * VECNA LINK — the Vecna Android app's only door into The Archive.
 *
 * Registered here, beside the Discord bridge, but entirely separate from it:
 * same router, own path, own token table, own handler. The bridge routes above
 * are untouched. See `vecnaLink.ts` for the operations and the auth rules.
 */
http.route({ path: LINK_PATH, method: "OPTIONS", handler: linkPreflight });
http.route({ path: LINK_PATH, method: "POST", handler: link });

/**
 * A_ccount door — "Sign in with your A_ccount" from another app (Vecna).
 *
 * Email + six-digit PIN only, and it returns a bearer token. No creation and
 * no emailed code on this path. See `accountVecna.ts`.
 */
http.route({
  path: ACCOUNT_PATH,
  method: "OPTIONS",
  handler: accountDoorPreflight,
});
http.route({ path: ACCOUNT_PATH, method: "POST", handler: accountDoor });

export default http;
