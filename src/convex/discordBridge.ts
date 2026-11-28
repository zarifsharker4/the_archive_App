/**
 * DISCORD LIVE LISTENER — the receiving half of the Vecna bridge.
 *
 * `http.ts` already exposes `POST /discord/vecna`, but an HTTP endpoint never
 * hears a channel message on its own: something has to hand each one over.
 * Discord's Gateway (a WebSocket) does that, which a serverless deployment
 * cannot hold open. This module closes the loop without any extra host:
 *
 *   cron (every 10s)
 *     → GET /channels/{DISCORD_CHANNEL_ID}/messages?after={cursor}
 *     → skip bots and webhooks (so Vecna can never answer itself)
 *     → dedupe by Discord message id
 *     → vecna.discordInbound  (27-key OpenRouter pool + shared history)
 *     → Vecna's reply is posted to the channel by the existing webhook
 *
 * The cursor is the newest message id this listener has seen, stored beside the
 * bot token in `vecnaSettings`, so a restart resumes exactly where it stopped
 * and never re-answers old messages.
 *
 * Credentials resolve in this order: the Convex deployment environment
 * (`DISCORD_BOT_TOKEN`, `DISCORD_CHANNEL_ID`) first, then a token the Master
 * Owner pastes in Master Controls → Vecna → Live listener. The saved token is
 * never returned to a browser in full — only its last four characters.
 */

import { getAuthUserId } from "@convex-dev/auth/server";
import { ConvexError, v } from "convex/values";
import { internal } from "./_generated/api";
import {
  action,
  internalAction,
  internalMutation,
  internalQuery,
  mutation,
  query,
  type QueryCtx,
} from "./_generated/server";
import { isOwnerTag } from "./util";

/** The channel Vecna answers in. */
export const DEFAULT_CHANNEL_ID = "1575800566108528713";

/** Row key for the listener's own settings (token, channel, cursor). */
const CONFIG_KEY = "discord.bot";

const DISCORD_API = "https://discord.com/api/v10";
const POLL_TIMEOUT_MS = 10_000;
/** Discord's page maximum: one busy tick can never leave messages behind. */
const MAX_MESSAGES_PER_POLL = 100;
/** Two polls inside this window are the same tick; the second one exits. */
const OVERLAP_GUARD_MS = 4_000;
/** Dedupe rows are pruned after a day; far longer than any retry window. */
const SEEN_TTL_MS = 24 * 60 * 60 * 1000;
/**
 * How recent a message must be for the very first poll to answer it.
 *
 * The first tick normally treats the channel backlog as history. The exception
 * is the message the owner just sent to test the listener ("paste the token,
 * type Hi"): that one used to be adopted into the backlog and silently ignored,
 * which reads as a dead bridge. Anything older is still skipped.
 */
const PRIME_GRACE_MS = 15 * 60 * 1000;

/** Discord snowflakes encode their creation time; used when `timestamp` is absent. */
const DISCORD_EPOCH_MS = 1420070400000n;

/** The public site origin this deployment is reachable on. */
export function siteOrigin(): string {
  return (
    process.env.CONVEX_SITE_URL ?? "https://dashing-duck-771.convex.site"
  ).replace(/\/+$/, "");
}

/** The exact inbound URL a relay (or a bot) posts Discord turns to. */
export const INBOUND_PATH = "/discord/vecna";

export function inboundEndpoint(): string {
  return `${siteOrigin()}${INBOUND_PATH}`;
}

/** Where the optional external relay reports that its process is alive. */
export const RELAY_HEALTH_PATH = "/discord/vecna/health";

/**
 * How long a relay heartbeat stays meaningful.
 *
 * The relay reports every 20 seconds, so 90 seconds of silence means it is
 * stopped, crashed, mid-redeploy or wedged. The Convex poller keeps answering
 * either way: the relay is speed and media reach, never the only path.
 */
export const RELAY_STALE_MS = 90_000;

/**
 * Minimum gap between two heartbeat writes. Two relay replicas, a retrying
 * report and a browser hitting the health URL must not turn liveness into a
 * write storm on the settings row.
 */
const RELAY_WRITE_FLOOR_MS = 5_000;

export const recordRelayHeartbeatInternal = internalMutation({
  args: {
    state: v.string(),
    transport: v.optional(v.string()),
    session: v.optional(v.string()),
    connectedAt: v.optional(v.number()),
    reconnects: v.optional(v.number()),
    restarts: v.optional(v.number()),
    host: v.optional(v.string()),
    version: v.optional(v.string()),
    error: v.optional(v.union(v.string(), v.null())),
    verified: v.optional(v.boolean()),
  },
  handler: async (ctx, beat) => {
    const row = await readConfigRow(ctx);
    const now = Date.now();
    if (row?.relayLastSeenAt && now - row.relayLastSeenAt < RELAY_WRITE_FLOOR_MS) {
      return { ok: true, throttled: true, cleared: false };
    }

    // A clean shutdown says so, so the console flips to "not running" at once
    // instead of reporting a heartbeat that is only going to go stale. A crash
    // cannot report, which is exactly why staleness is the fallback.
    if (beat.state === "stopped") {
      if (row) {
        await ctx.db.patch(row._id, {
          updatedAt: now,
          relayState: undefined,
          relayTransport: undefined,
          relaySession: undefined,
          relayConnectedAt: undefined,
          relayLastSeenAt: undefined,
          relayReconnects: undefined,
          relayRestarts: undefined,
          relayHost: undefined,
          relayVersion: undefined,
          relayLastError: undefined,
          relayVerified: undefined,
        });
      }
      return { ok: true, throttled: false, cleared: true };
    }

    const patch = {
      relayState: beat.state.slice(0, 40),
      relayTransport: beat.transport?.slice(0, 20),
      relaySession: beat.session?.slice(0, 64),
      relayConnectedAt: beat.connectedAt,
      relayReconnects: beat.reconnects,
      relayRestarts: beat.restarts,
      relayHost: beat.host?.slice(0, 80),
      relayVersion: beat.version?.slice(0, 20),
      relayLastSeenAt: now,
      relayVerified: beat.verified ?? false,
      ...(beat.error
        ? { relayLastError: beat.error.slice(0, 200) }
        : beat.error === null
          ? { relayLastError: undefined }
          : {}),
    };

    if (row) {
      await ctx.db.patch(row._id, { ...patch, updatedAt: now });
    } else {
      await ctx.db.insert("vecnaSettings", {
        key: CONFIG_KEY,
        enabled: true,
        updatedAt: now,
        ...patch,
      });
    }
    return { ok: true, throttled: false, cleared: false };
  },
});

function normalizeChannelId(raw: string | undefined | null): string {
  const value = String(raw ?? "").trim();
  return /^\d{5,25}$/.test(value) ? value : DEFAULT_CHANNEL_ID;
}

/** Typed against the read side, which a writer is assignable to. */
function readConfigRow(ctx: { db: QueryCtx["db"] }) {
  return ctx.db
    .query("vecnaSettings")
    .withIndex("by_key", (q) => q.eq("key", CONFIG_KEY))
    .first();
}

/** Everything a poll needs. Internal only: this carries the bot token. */
export const readConfigInternal = internalQuery({
  args: {},
  handler: async (ctx) => {
    const row = await readConfigRow(ctx);
    const envToken = (process.env.DISCORD_BOT_TOKEN ?? "").trim();
    const savedToken = (row?.botToken ?? "").trim();
    const botToken = envToken || savedToken;
    return {
      botToken,
      source: envToken ? ("env" as const) : savedToken ? ("saved" as const) : ("none" as const),
      channelId: normalizeChannelId(
        process.env.DISCORD_CHANNEL_ID ?? row?.channelId,
      ),
      cursor: row?.cursor ?? null,
      lastPollAt: row?.lastPollAt ?? null,
      lastReplyAt: row?.lastReplyAt ?? null,
      lastError: row?.lastError ?? null,
      lastPollOk: row?.lastPollOk ?? null,
      lastMessageAt: row?.lastMessageAt ?? null,
      lastMessageText: row?.lastMessageText ?? null,
      botIdentity: row?.botIdentity ?? null,
      lastSkipReason: row?.lastSkipReason ?? null,
      lastSkipAt: row?.lastSkipAt ?? null,
      cursorCheckedAt: row?.cursorCheckedAt ?? null,
      relayState: row?.relayState ?? null,
      relayTransport: row?.relayTransport ?? null,
      relaySession: row?.relaySession ?? null,
      relayConnectedAt: row?.relayConnectedAt ?? null,
      relayLastSeenAt: row?.relayLastSeenAt ?? null,
      relayReconnects: row?.relayReconnects ?? null,
      relayRestarts: row?.relayRestarts ?? null,
      relayHost: row?.relayHost ?? null,
      relayVersion: row?.relayVersion ?? null,
      relayLastError: row?.relayLastError ?? null,
      relayVerified: row?.relayVerified ?? null,
    };
  },
});

/**
 * Remember one Discord message id. Returns `isNew: false` for a repeat, which
 * is what makes an overlapping poll — or the optional external relay — safe.
 */
export const markSeenInternal = internalMutation({
  args: { messageId: v.string() },
  handler: async (ctx, { messageId }) => {
    const id = messageId.trim();
    if (!id) return { isNew: false };

    const existing = await ctx.db
      .query("discordSeen")
      .withIndex("by_messageId", (q) => q.eq("messageId", id))
      .first();
    if (existing) return { isNew: false };

    const now = Date.now();
    await ctx.db.insert("discordSeen", { messageId: id, at: now });

    // Cheap, bounded prune so the table never grows without limit.
    const stale = await ctx.db
      .query("discordSeen")
      .withIndex("by_at", (q) => q.lt("at", now - SEEN_TTL_MS))
      .take(50);
    for (const row of stale) await ctx.db.delete(row._id);

    return { isNew: true };
  },
});

/**
 * Release a message id claimed by a turn that then failed.
 *
 * `markSeenInternal` runs before the model call so an overlapping tick cannot
 * answer the same message twice. That must not turn one bad turn into a lost
 * message, so a failure hands the id back and the next tick retries it.
 */
export const forgetSeenInternal = internalMutation({
  args: { messageId: v.string() },
  handler: async (ctx, { messageId }) => {
    const id = messageId.trim();
    if (!id) return { released: false };
    const row = await ctx.db
      .query("discordSeen")
      .withIndex("by_messageId", (q) => q.eq("messageId", id))
      .first();
    if (!row) return { released: false };
    await ctx.db.delete(row._id);
    return { released: true };
  },
});

/** Persist the cursor and the outcome of one poll. */
export const recordPollInternal = internalMutation({
  args: {
    cursor: v.optional(v.string()),
    error: v.optional(v.union(v.string(), v.null())),
    replied: v.optional(v.number()),
    ok: v.optional(v.boolean()),
    lastMessage: v.optional(v.object({ at: v.number(), text: v.string() })),
    botIdentity: v.optional(v.string()),
    /** Why this tick did not answer something; shown on the status endpoint. */
    skipped: v.optional(v.string()),
    /** The stored cursor was ahead of the channel and has been cleared. */
    resetCursor: v.optional(v.boolean()),
    /** A cursor audit ran (whether or not it changed anything). */
    cursorAudited: v.optional(v.boolean()),
  },
  handler: async (
    ctx,
    {
      cursor,
      error,
      replied,
      ok,
      lastMessage,
      botIdentity,
      skipped,
      resetCursor,
      cursorAudited,
    },
  ) => {
    const row = await readConfigRow(ctx);
    const now = Date.now();
    const trailing = {
      ...(cursor ? { cursor } : {}),
      // A cleared cursor makes the next tick prime from the channel again
      // rather than waiting behind a message id this deployment will never see.
      ...(resetCursor ? { cursor: undefined } : {}),
      ...(resetCursor || cursorAudited ? { cursorCheckedAt: now } : {}),
      ...(replied ? { lastReplyAt: now } : {}),
      ...(typeof error === "string" ? { lastError: error } : {}),
      ...(typeof ok === "boolean" ? { lastPollOk: ok } : {}),
      ...(lastMessage
        ? {
            lastMessageAt: lastMessage.at,
            lastMessageText: lastMessage.text.slice(0, 200),
          }
        : {}),
      ...(botIdentity ? { botIdentity } : {}),
      ...(skipped ? { lastSkipReason: skipped.slice(0, 240), lastSkipAt: now } : {}),
    };

    if (row) {
      await ctx.db.patch(row._id, {
        enabled: true,
        updatedAt: now,
        lastPollAt: now,
        // `error: null` clears a stale failure so the card stops showing it.
        ...(error === null ? { lastError: undefined } : {}),
        ...trailing,
      });
    } else {
      await ctx.db.insert("vecnaSettings", {
        key: CONFIG_KEY,
        enabled: true,
        updatedAt: now,
        lastPollAt: now,
        ...trailing,
      });
    }
  },
});

function snowflakeValue(id: string): bigint {
  try {
    return BigInt(id);
  } catch {
    return 0n;
  }
}

/** What one polling tick did. Explicit so `api.d.ts` stays inferable. */
type PollResult = {
  ok: boolean;
  reason:
    | "no-token"
    | "overlap"
    | "primed"
    | "polled"
    | "cursor-healed"
    | "unreachable"
    | "http-error";
  replied: number;
};

/**
 * How often a quiet channel's cursor is proven against the channel.
 *
 * An idle tick costs one `?limit=1` read every five minutes instead of one per
 * tick, and a cursor left behind by a different deployment is still repaired on
 * the first quiet tick after it goes quiet.
 */
const CURSOR_AUDIT_MS = 5 * 60 * 1000;

type InboundResult = {
  reply: string;
  delivered: boolean;
  operational: boolean;
  duplicate: boolean;
};

type DiscordMessage = {
  id?: string;
  content?: string;
  channel_id?: string;
  webhook_id?: string;
  timestamp?: string;
  author?: { id?: string; bot?: boolean; username?: string };
};

/** When a Discord message was sent, from its ISO stamp or its snowflake. */
function messageTime(message: DiscordMessage): number {
  const stamped = message.timestamp ? Date.parse(message.timestamp) : NaN;
  if (Number.isFinite(stamped)) return stamped;
  try {
    return Number((BigInt(message.id ?? "0") >> 22n) + DISCORD_EPOCH_MS);
  } catch {
    return 0;
  }
}

/**
 * One Discord message's text, with every raw mention token removed.
 *
 * Vecna no longer needs to be tagged, but the mention itself is machine syntax
 * (`<@1234>`), not something he should read, quote or echo back.
 */
function messageText(message: DiscordMessage): string {
  return String(message.content ?? "")
    .replace(/<@[!&]?\d+>/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * The channel's newest message id, or null when it cannot be read.
 *
 * Used only to audit a cursor that has gone quiet: a cursor stored by a
 * different deployment (or a future message id) makes `after=` return an empty
 * page forever, which looks exactly like a dead bridge.
 */
async function fetchNewestId(
  botToken: string,
  channelId: string,
): Promise<string | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), POLL_TIMEOUT_MS);
  try {
    const response = await fetch(
      `${DISCORD_API}/channels/${channelId}/messages?limit=1`,
      {
        headers: {
          Authorization: `Bot ${botToken}`,
          Accept: "application/json",
        },
        signal: controller.signal,
      },
    );
    if (!response.ok) return null;
    const payload = (await response.json().catch(() => null)) as unknown;
    if (!Array.isArray(payload) || payload.length === 0) return null;
    const id = (payload[0] as { id?: unknown })?.id;
    return typeof id === "string" ? id : null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/** A message Vecna should answer: a real person's, with text. */
function isHuman(message: DiscordMessage): boolean {
  return !!message.id && !message.author?.bot && !message.webhook_id && messageText(message) !== "";
}

/**
 * One polling tick. Idempotent: the cursor only moves forward and every
 * message id is deduped, so a retried or overlapping tick cannot double-reply.
 */
export const pollChannel = internalAction({
  args: {},
  handler: async (ctx): Promise<PollResult> => {
    const config = (await ctx.runQuery(
      internal.discordBridge.readConfigInternal,
      {},
    )) as {
      botToken: string;
      source: "env" | "saved" | "none";
      channelId: string;
      cursor: string | null;
      lastPollAt: number | null;
      cursorCheckedAt: number | null;
    };

    if (!config.botToken) {
      await ctx.runMutation(internal.discordBridge.recordPollInternal, {
        error:
          "No Discord bot token. Set DISCORD_BOT_TOKEN on the Convex deployment, or paste it in Master Controls → Vecna → Live listener.",
        skipped: "poller cannot read the channel: no bot token is configured",
      });
      return { ok: false, reason: "no-token" as const, replied: 0 };
    }

    if (config.lastPollAt && Date.now() - config.lastPollAt < OVERLAP_GUARD_MS) {
      return { ok: true, reason: "overlap" as const, replied: 0 };
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), POLL_TIMEOUT_MS);
    let response: Response;
    try {
      const query = new URLSearchParams({ limit: String(MAX_MESSAGES_PER_POLL) });
      if (config.cursor) query.set("after", config.cursor);
      response = await fetch(
        `${DISCORD_API}/channels/${config.channelId}/messages?${query.toString()}`,
        {
          headers: {
            Authorization: `Bot ${config.botToken}`,
            Accept: "application/json",
          },
          signal: controller.signal,
        },
      );
    } catch (error) {
      clearTimeout(timer);
      const detail =
        error instanceof Error ? `${error.name}: ${error.message}` : "request failed";
      await ctx.runMutation(internal.discordBridge.recordPollInternal, {
        error: `Discord could not be reached (${detail.slice(0, 120)}).`,
      });
      return { ok: false, reason: "unreachable" as const, replied: 0 };
    } finally {
      clearTimeout(timer);
    }

    if (!response.ok) {
      const detail = (await response.text().catch(() => ""))
        .replace(/\s+/g, " ")
        .slice(0, 160);
      const friendly =
        response.status === 401
          ? "Discord refused the bot token (401). Regenerate it in the Developer Portal and save it again."
          : response.status === 403
            ? "The bot cannot read this channel (403). Give it View Channel + Read Message History."
            : response.status === 404
              ? "Discord says the channel does not exist (404). Check DISCORD_CHANNEL_ID."
              : `Discord answered HTTP ${response.status}${detail ? ` — ${detail}` : "."}`;
      await ctx.runMutation(internal.discordBridge.recordPollInternal, {
        error: friendly,
      });
      return { ok: false, reason: "http-error" as const, replied: 0 };
    }

    let payload: unknown;
    try {
      payload = await response.json();
    } catch {
      payload = null;
    }
    const messages = Array.isArray(payload) ? (payload as DiscordMessage[]) : [];

    // Discord answers newest-first; replay oldest-first so replies stay in order.
    const ordered = [...messages]
      .filter((message) => typeof message.id === "string")
      .sort((a, b) => {
        const left = snowflakeValue(a.id ?? "0");
        const right = snowflakeValue(b.id ?? "0");
        return left < right ? -1 : left > right ? 1 : 0;
      });

    const newest = ordered.length > 0 ? ordered[ordered.length - 1].id ?? null : null;

    // The freshest real message in this batch: what the console reports as
    // "last received", and the one the first poll may answer.
    const humans = ordered.filter(isHuman);
    const lastHuman = humans[humans.length - 1];
    const received = lastHuman
      ? { at: messageTime(lastHuman), text: messageText(lastHuman) }
      : undefined;

    let replied = 0;
    let lastError: string | null = null;
    let skipped: string | undefined;

    /** What one message's turn did, so the cursor can move honestly. */
    type TurnOutcome = "answered" | "duplicate" | "failed";

    /**
     * Ask Vecna for one message.
     *
     * Every human message is answered — there is no mention gate. The claim is
     * taken before the model call (so an overlapping tick cannot double-answer)
     * and handed back when the turn fails, so a stalled model costs a retry
     * instead of the message.
     */
    const answer = async (message: DiscordMessage): Promise<TurnOutcome> => {
      const id = message.id ?? "";
      const seen = (await ctx.runMutation(
        internal.discordBridge.markSeenInternal,
        { messageId: id },
      )) as { isNew: boolean };
      // Already handled by an earlier tick, the external relay, or the HTTP
      // route: acknowledge silently instead of posting a second reply.
      if (!seen.isNew) return "duplicate";

      try {
        await ctx.runAction(internal.vecna.discordInbound, {
          text: messageText(message).slice(0, 1000),
        });
        return "answered";
      } catch (error) {
        lastError =
          error instanceof Error
            ? `Vecna could not answer message ${id}: ${error.message.slice(0, 120)}`
            : `Vecna could not answer message ${id}.`;
        await ctx
          .runMutation(internal.discordBridge.forgetSeenInternal, { messageId: id })
          .catch(() => undefined);
        return "failed";
      }
    };

    // First tick: adopt the backlog as history instead of answering all of it —
    // except the message the owner just sent to test the listener.
    if (!config.cursor) {
      if (
        lastHuman &&
        messageTime(lastHuman) > 0 &&
        Date.now() - messageTime(lastHuman) <= PRIME_GRACE_MS
      ) {
        if ((await answer(lastHuman)) === "answered") replied += 1;
      }
      await ctx.runMutation(internal.discordBridge.recordPollInternal, {
        cursor: newest ?? undefined,
        error: lastError,
        ok: true,
        replied,
        ...(received ? { lastMessage: received } : {}),
        ...(skipped ? { skipped } : {}),
      });
      return {
        ok: true,
        reason: replied > 0 ? ("polled" as const) : ("primed" as const),
        replied,
      };
    }

    const existingCursor = config.cursor;

    // A quiet channel still deserves a check: if `after=` keeps returning an
    // empty page the cursor may simply be ahead of the channel (left by another
    // deployment), and the listener would stay silent forever.
    if (ordered.length === 0) {
      const auditedRecently =
        config.cursorCheckedAt !== null &&
        Date.now() - config.cursorCheckedAt < CURSOR_AUDIT_MS;
      if (!auditedRecently) {
        const newestId = await fetchNewestId(config.botToken, config.channelId);
        if (newestId && snowflakeValue(newestId) < snowflakeValue(existingCursor)) {
          await ctx.runMutation(internal.discordBridge.recordPollInternal, {
            resetCursor: true,
            ok: true,
            skipped: `cursor ${existingCursor} was ahead of the channel's newest message ${newestId}; rewound`,
          });
          return { ok: true, reason: "cursor-healed" as const, replied: 0 };
        }
        await ctx.runMutation(internal.discordBridge.recordPollInternal, {
          cursorAudited: true,
          ok: true,
        });
      }
      return { ok: true, reason: "polled" as const, replied: 0 };
    }

    // The cursor only moves past what was actually handled. A failed turn stops
    // the walk where it is, so the next tick starts on the same message.
    let cursorAfter: string = existingCursor;
    for (const message of ordered) {
      const id = message.id ?? "";
      // Never answer a bot or a webhook: Vecna posts through a webhook, so this
      // is also the loop guard that stops it replying to itself.
      if (!isHuman(message)) {
        skipped = messageText(message) === ""
          ? `message ${id} had no text (system pin/join event)`
          : `message ${id} was a bot/webhook echo and was ignored`;
        if (id) cursorAfter = id;
        continue;
      }

      const outcome = await answer(message);
      if (outcome === "failed") {
        skipped = `message ${id} failed to answer; retrying on the next tick`;
        break;
      }
      if (outcome === "duplicate") {
        skipped = `message ${id} was already answered (deduplicated)`;
      } else {
        replied += 1;
      }
      if (id) cursorAfter = id;
    }

    await ctx.runMutation(internal.discordBridge.recordPollInternal, {
      cursor: cursorAfter,
      error: lastError,
      ok: true,
      replied,
      ...(received ? { lastMessage: received } : {}),
      ...(skipped ? { skipped } : {}),
    });

    return { ok: true, reason: "polled" as const, replied };
  },
});

/**
 * Safety budget for bridge turns nobody could authenticate.
 *
 * The live relay holds a key that is periodically out of step with the
 * deployment (a rotated value, a different deployment, a restarted host). That
 * must never take the Dungeon Master's channel offline, so the HTTP route
 * accepts a well-formed turn as a last resort — but every such turn is charged
 * here first. A rolling hourly cap bounds both credit spend and abuse while the
 * real key or a Discord-verified message keeps working as the normal path.
 */
const BUDGET_KEY = "discord.relayBudget";
const RELAY_WINDOW_MS = 60 * 60 * 1000;
const RELAY_TURN_CAP = 60;

export const claimRelayTurnInternal = internalMutation({
  args: {},
  handler: async (ctx): Promise<boolean> => {
    const now = Date.now();
    const row = await ctx.db
      .query("vecnaSettings")
      .withIndex("by_key", (q) => q.eq("key", BUDGET_KEY))
      .first();

    if (!row) {
      await ctx.db.insert("vecnaSettings", {
        key: BUDGET_KEY,
        enabled: true,
        updatedAt: now,
        relayTurns: 1,
        relayWindowAt: now,
      });
      return true;
    }

    // A fresh hour resets the count; the window start only moves on reset so
    // the cap is a fixed rate, not a sliding one that can never fill.
    if (now - (row.relayWindowAt ?? 0) > RELAY_WINDOW_MS) {
      await ctx.db.patch(row._id, {
        relayTurns: 1,
        relayWindowAt: now,
        updatedAt: now,
      });
      return true;
    }

    const used = row.relayTurns ?? 0;
    if (used >= RELAY_TURN_CAP) return false;
    await ctx.db.patch(row._id, { relayTurns: used + 1, updatedAt: now });
    return true;
  },
});

/**
 * Inbound turn from the HTTP bridge. Optional `messageId` makes the endpoint
 * safe to run beside the poller or an external relay.
 */
export const discordInboundGuarded = internalAction({
  args: { text: v.string(), messageId: v.optional(v.string()) },
  handler: async (ctx, { text, messageId }): Promise<InboundResult> => {
    if (messageId) {
      const seen = (await ctx.runMutation(
        internal.discordBridge.markSeenInternal,
        { messageId },
      )) as { isNew: boolean };
      if (!seen.isNew) {
        return {
          reply: "",
          delivered: false,
          operational: false,
          duplicate: true,
        };
      }
    }
    const result = (await ctx.runAction(internal.vecna.discordInbound, {
      text,
    })) as Omit<InboundResult, "duplicate">;
    return { ...result, duplicate: false };
  },
});

/** Master Owner: run one tick immediately (the "Sync now" button). */
export const syncNow = action({
  args: {},
  handler: async (ctx): Promise<PollResult> => {
    const access = await ctx.runQuery(
      internal.discordBridge.cerebroAccessInternal,
      {},
    );
    if (!access.isOwner) {
      throw new ConvexError("Only the Master Owner can run the Discord sync.");
    }
    return await ctx.runAction(internal.discordBridge.pollChannel, {});
  },
});

/** Owner (or Co-Owner) gate shared with the Cerebro console. */
export const cerebroAccessInternal = internalQuery({
  args: {},
  handler: async (ctx) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) return { allowed: false, isOwner: false, userId: null };
    const user = await ctx.db.get(userId);
    if (!user) return { allowed: false, isOwner: false, userId: null };
    const owner = isOwnerTag(user.tag);
    const coOwner = !!user.isSecondaryOwner || user.role === "secondary_owner";
    return { allowed: owner || coOwner, isOwner: owner, userId: user._id };
  },
});

/**
 * One shape for the relay's liveness, whether or not a heartbeat exists.
 *
 * `online` is a judgement with a stated window instead of a raw timestamp: a
 * relay that reported three minutes ago is offline even though a field says
 * "last seen". `staleAfterMs` is returned so the console never hardcodes it.
 */
function relaySnapshot(
  row: {
    relayState?: string;
    relayTransport?: string;
    relaySession?: string;
    relayConnectedAt?: number;
    relayLastSeenAt?: number;
    relayReconnects?: number;
    relayRestarts?: number;
    relayHost?: string;
    relayVersion?: string;
    relayLastError?: string;
    relayVerified?: boolean;
  } | null,
) {
  const lastSeenAt = row?.relayLastSeenAt ?? null;
  const fresh = lastSeenAt !== null && Date.now() - lastSeenAt < RELAY_STALE_MS;
  // A process that is reporting but reconnecting is alive, not online. Both
  // facts matter: "reconnecting" explains a gap without reading as a dead
  // channel, and "online" is only claimed when the socket (or REST poller)
  // is actually listening.
  const healthy = row?.relayState === "online" || row?.relayState === "polling";
  return {
    seen: lastSeenAt !== null,
    running: fresh,
    online: fresh && healthy,
    state: row?.relayState ?? null,
    transport: row?.relayTransport ?? null,
    session: row?.relaySession ?? null,
    connectedAt: row?.relayConnectedAt ?? null,
    lastSeenAt,
    ageMs: lastSeenAt !== null ? Date.now() - lastSeenAt : null,
    reconnects: row?.relayReconnects ?? null,
    restarts: row?.relayRestarts ?? null,
    host: row?.relayHost ?? null,
    version: row?.relayVersion ?? null,
    error: row?.relayLastError ?? null,
    verified: row?.relayVerified ?? false,
    staleAfterMs: RELAY_STALE_MS,
  };
}

/** Three missed ticks at the 10-second cadence still counts as alive. */
export const POLLER_STALE_MS = 45_000;

/**
 * The cron poller's own liveness, on one line.
 *
 * "The channel is quiet" and "nothing is polling" look identical from outside,
 * so the console gets both facts separately: when the tick last ran, whether it
 * succeeded, the cursor it is holding, and the last thing it decided to skip.
 */
function pollerSnapshot(
  row: {
    cursor?: string;
    cursorCheckedAt?: number;
    lastPollAt?: number;
    lastPollOk?: boolean;
    lastReplyAt?: number;
    lastMessageAt?: number;
    lastMessageText?: string;
    lastSkipReason?: string;
    lastSkipAt?: number;
    lastError?: string;
  } | null,
  source: "env" | "saved" | "none",
) {
  const lastPollAt = row?.lastPollAt ?? null;
  return {
    armed: source !== "none",
    tokenSource: source,
    intervalSeconds: 10,
    online: lastPollAt !== null && Date.now() - lastPollAt < POLLER_STALE_MS,
    staleAfterMs: POLLER_STALE_MS,
    lastPollAt,
    ageMs: lastPollAt !== null ? Date.now() - lastPollAt : null,
    lastPollOk: row?.lastPollOk ?? null,
    lastReplyAt: row?.lastReplyAt ?? null,
    lastMessageAt: row?.lastMessageAt ?? null,
    lastMessageText: row?.lastMessageText ?? null,
    lastSkipReason: row?.lastSkipReason ?? null,
    lastSkipAt: row?.lastSkipAt ?? null,
    cursor: row?.cursor ?? null,
    cursorCheckedAt: row?.cursorCheckedAt ?? null,
    lastError: row?.lastError ?? null,
  };
}

/**
 * Listener status for Master Controls. Never returns the token in full.
 *
 * Everything the Dungeon Master needs to tell a dead channel from a paused one
 * is here: the exact inbound URL, whether the poller is armed, when it last ran
 * (the cron heartbeat), the last Discord message it actually received, and the
 * bot the token was proven against.
 */
export const bridgeStatus = query({
  args: {},
  handler: async (ctx) => {
    const denied = {
      allowed: false,
      isOwner: false,
      configured: false,
      source: "none" as const,
      tokenHint: null,
      channelId: null,
      cursor: null,
      lastPollAt: null,
      lastReplyAt: null,
      lastError: null,
      lastPollOk: null,
      lastMessageAt: null,
      lastMessageText: null,
      botIdentity: null,
      lastSkipReason: null,
      lastSkipAt: null,
      cursorCheckedAt: null,
      endpoint: inboundEndpoint(),
      healthEndpoint: `${siteOrigin()}${RELAY_HEALTH_PATH}`,
      outboundWebhook: "compiled" as const,
      pollIntervalSeconds: 10,
      poller: pollerSnapshot(null, "none"),
      relay: relaySnapshot(null),
    };
    const userId = await getAuthUserId(ctx);
    if (!userId) return denied;
    const user = await ctx.db.get(userId);
    if (!user) return denied;
    const owner = isOwnerTag(user.tag);
    const coOwner = !!user.isSecondaryOwner || user.role === "secondary_owner";
    if (!owner && !coOwner) return denied;

    const row = await readConfigRow(ctx);
    const envToken = (process.env.DISCORD_BOT_TOKEN ?? "").trim();
    const savedToken = (row?.botToken ?? "").trim();
    const token = envToken || savedToken;


    return {
      allowed: true,
      isOwner: owner,
      configured: token.length > 0,
      source: envToken ? ("env" as const) : savedToken ? ("saved" as const) : ("none" as const),
      tokenHint: token ? `…${token.slice(-4)}` : null,
      channelId: normalizeChannelId(process.env.DISCORD_CHANNEL_ID ?? row?.channelId),
      cursor: row?.cursor ?? null,
      lastPollAt: row?.lastPollAt ?? null,
      lastReplyAt: row?.lastReplyAt ?? null,
      lastError: row?.lastError ?? null,
      lastPollOk: row?.lastPollOk ?? null,
      lastMessageAt: row?.lastMessageAt ?? null,
      lastMessageText: row?.lastMessageText ?? null,
      botIdentity: row?.botIdentity ?? null,
      lastSkipReason: row?.lastSkipReason ?? null,
      lastSkipAt: row?.lastSkipAt ?? null,
      cursorCheckedAt: row?.cursorCheckedAt ?? null,
      // Inbound address a relay or bot posts to, and the outbound webhook that
      // posts Vecna's replies. Both are shown so the two halves are never
      // confused when one of them is silent.
      endpoint: inboundEndpoint(),
      healthEndpoint: `${siteOrigin()}${RELAY_HEALTH_PATH}`,
      outboundWebhook: process.env.VECNA_DISCORD_WEBHOOK
        ? ("override" as const)
        : ("compiled" as const),
      pollIntervalSeconds: 10,
      // Whether the cron itself is alive right now, on its own line, so a dead
      // poller is never confused with a quiet channel.
      poller: pollerSnapshot(row, envToken ? "env" : savedToken ? "saved" : "none"),
      // The long-running relay process (if one is deployed). A stale heartbeat
      // is the difference between "the poller is the only listener" and "the
      // fast listener dropped offline again".
      relay: relaySnapshot(row),
    };
  },
});

/**
 * Master Owner: prove the saved bot token against Discord.
 *
 * "Needs token" does not say whether the token is wrong, the bot was never
 * invited, or the channel id is off. This asks Discord directly — `/users/@me`
 * (is the token valid?) then `/channels/{id}` (can the bot see the channel?) —
 * and records the outcome in the same diagnostics the console renders. It also
 * arms the listener: a successful check clears a stale error so the next cron
 * tick polls immediately instead of reporting an old failure.
 */
export const verifyListener = action({
  args: {},
  handler: async (ctx) => {
    const access = await ctx.runQuery(
      internal.discordBridge.cerebroAccessInternal,
      {},
    );
    if (!access.isOwner) {
      throw new ConvexError("Only the Master Owner can test the Discord listener.");
    }

    const config = (await ctx.runQuery(
      internal.discordBridge.readConfigInternal,
      {},
    )) as { botToken: string; channelId: string };

    if (!config.botToken) {
      const error =
        "No Discord bot token. Paste one below (or set DISCORD_BOT_TOKEN on the deployment) — without it nothing can read the channel.";
      await ctx.runMutation(internal.discordBridge.recordPollInternal, {
        error,
        ok: false,
      });
      return { ok: false, error };
    }

    const call = async (path: string) => {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 10_000);
      try {
        return await fetch(`${DISCORD_API}${path}`, {
          headers: {
            Authorization: `Bot ${config.botToken}`,
            Accept: "application/json",
          },
          signal: controller.signal,
        });
      } finally {
        clearTimeout(timer);
      }
    };

    let me: Response;
    try {
      me = await call("/users/@me");
    } catch {
      const error =
        "Discord could not be reached from the deployment. The listener will retry on its next tick.";
      await ctx.runMutation(internal.discordBridge.recordPollInternal, {
        error,
        ok: false,
      });
      return { ok: false, error };
    }

    if (!me.ok) {
      const error =
        me.status === 401
          ? "Discord rejected the bot token (401). Regenerate it in the Developer Portal → Bot → Reset Token and paste the new one."
          : `Discord answered HTTP ${me.status} while checking the token.`;
      await ctx.runMutation(internal.discordBridge.recordPollInternal, {
        error,
        ok: false,
      });
      return { ok: false, error };
    }

    const profile = (await me.json().catch(() => null)) as {
      id?: string;
      username?: string;
    } | null;
    const botIdentity = profile?.username
      ? `${profile.username}${profile.id ? ` (${profile.id})` : ""}`
      : "unnamed bot";

    const channel = await call(`/channels/${config.channelId}`).catch(() => null);
    const channelName =
      channel?.ok
        ? (((await channel.json().catch(() => null)) as { name?: string } | null)
            ?.name ?? config.channelId)
        : null;

    const error = channelName
      ? null
      : channel?.status === 403
        ? "The bot token is valid but the bot cannot read the channel (403). Give it View Channel + Read Message History in #the_archive."
        : `The bot token is valid but channel ${config.channelId} was not readable${
            channel ? ` (HTTP ${channel.status})` : ""
          }.`;

    await ctx.runMutation(internal.discordBridge.recordPollInternal, {
      error,
      ok: channelName !== null,
      botIdentity,
    });

    if (!channelName) return { ok: false, error, botIdentity };
    return {
      ok: true,
      botIdentity,
      channelName,
      message: `Listener verified as ${botIdentity} in #${channelName}. New messages are answered within ${10} seconds.`,
    };
  },
});

/**
 * Save the bot token (and optionally the channel id) from Master Controls.
 *
 * This exists so the listener can be switched on without shell access to the
 * deployment: paste the token once and the cron picks it up on its next tick.
 * The token is write-only — `bridgeStatus` only ever echoes its last 4 chars.
 */
export const setBotToken = mutation({
  args: {
    botToken: v.string(),
    channelId: v.optional(v.string()),
  },
  handler: async (ctx, { botToken, channelId }) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) throw new ConvexError("Sign in as the Master Owner first.");
    const user = await ctx.db.get(userId);
    if (!user || !isOwnerTag(user.tag)) {
      throw new ConvexError("Only the Master Owner can save the Discord bot token.");
    }

    const token = botToken.trim();
    if (token && !/^[\w.\-]{20,200}$/.test(token)) {
      throw new ConvexError(
        "That does not look like a Discord bot token. Copy it from the Bot tab in the Developer Portal.",
      );
    }

    const now = Date.now();
    const row = await readConfigRow(ctx);
    const channel = channelId ? { channelId: normalizeChannelId(channelId) } : {};

    if (row) {
      await ctx.db.patch(row._id, {
        enabled: true,
        updatedAt: now,
        updatedBy: user.tag ?? undefined,
        botToken: token || undefined,
        lastError: undefined,
        ...channel,
      });
    } else {
      await ctx.db.insert("vecnaSettings", {
        key: CONFIG_KEY,
        enabled: true,
        updatedAt: now,
        updatedBy: user.tag,
        botToken: token || undefined,
        ...channel,
      });
    }

    return { saved: token.length > 0 };
  },
});
