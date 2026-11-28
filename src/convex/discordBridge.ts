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
const MAX_MESSAGES_PER_POLL = 25;
/** Two polls inside this window are the same tick; the second one exits. */
const OVERLAP_GUARD_MS = 4_000;
/** Dedupe rows are pruned after a day; far longer than any retry window. */
const SEEN_TTL_MS = 24 * 60 * 60 * 1000;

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

/** Persist the cursor and the outcome of one poll. */
export const recordPollInternal = internalMutation({
  args: {
    cursor: v.optional(v.string()),
    error: v.optional(v.union(v.string(), v.null())),
    replied: v.optional(v.number()),
  },
  handler: async (ctx, { cursor, error, replied }) => {
    const row = await readConfigRow(ctx);
    const now = Date.now();
    const trailing = {
      ...(cursor ? { cursor } : {}),
      ...(replied ? { lastReplyAt: now } : {}),
      ...(typeof error === "string" ? { lastError: error } : {}),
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
    | "unreachable"
    | "http-error";
  replied: number;
};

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
  author?: { id?: string; bot?: boolean; username?: string };
};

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
    };

    if (!config.botToken) {
      await ctx.runMutation(internal.discordBridge.recordPollInternal, {
        error:
          "No Discord bot token. Set DISCORD_BOT_TOKEN on the Convex deployment, or paste it in Master Controls → Vecna → Live listener.",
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

    // First tick: adopt the backlog as history instead of answering all of it.
    if (!config.cursor) {
      await ctx.runMutation(internal.discordBridge.recordPollInternal, {
        cursor: newest ?? undefined,
        error: null,
      });
      return { ok: true, reason: "primed" as const, replied: 0 };
    }

    let replied = 0;
    let lastError: string | null = null;

    for (const message of ordered) {
      const id = message.id ?? "";
      // Never answer a bot or a webhook: Vecna posts through a webhook, so this
      // is also the loop guard that stops it replying to itself.
      if (!id || message.author?.bot || message.webhook_id) continue;

      const text = String(message.content ?? "").trim();
      if (!text) continue;

      const seen = (await ctx.runMutation(
        internal.discordBridge.markSeenInternal,
        { messageId: id },
      )) as { isNew: boolean };
      if (!seen.isNew) continue;

      try {
        await ctx.runAction(internal.vecna.discordInbound, {
          text: text.slice(0, 1000),
        });
        replied += 1;
      } catch (error) {
        lastError =
          error instanceof Error
            ? `Vecna could not answer message ${id}: ${error.message.slice(0, 120)}`
            : `Vecna could not answer message ${id}.`;
      }
    }

    if (newest) {
      await ctx.runMutation(internal.discordBridge.recordPollInternal, {
        cursor: newest,
        error: lastError,
        replied,
      });
    } else if (lastError) {
      await ctx.runMutation(internal.discordBridge.recordPollInternal, {
        error: lastError,
      });
    }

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

/** Listener status for Master Controls. Never returns the token in full. */
export const bridgeStatus = query({
  args: {},
  handler: async (ctx) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) {
      return { allowed: false, configured: false, source: "none" as const };
    }
    const user = await ctx.db.get(userId);
    if (!user) {
      return { allowed: false, configured: false, source: "none" as const };
    }
    const owner = isOwnerTag(user.tag);
    const coOwner = !!user.isSecondaryOwner || user.role === "secondary_owner";
    if (!owner && !coOwner) {
      return { allowed: false, configured: false, source: "none" as const };
    }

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
