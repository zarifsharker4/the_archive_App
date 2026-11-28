#!/usr/bin/env node
/**
 * DISCORD ↔ VECNA RELAY
 *
 * A Discord webhook can only post, so it can never deliver a channel message to
 * Vecna. This small bot closes that half of the loop:
 *
 *   Discord channel message
 *     → this relay (Gateway v10, MESSAGE_CONTENT intent)
 *     → POST {VECNA_BRIDGE_URL} with the bridge key
 *     → Vecna (OpenRouter pool + synced history + app context)
 *     → the `vecna` Discord webhook, posted by the Convex endpoint itself.
 *
 * Why zero dependencies: the script only needs the global `fetch` and
 * `WebSocket` that ship with Node 22+. There is nothing to install, so it can be
 * copied to any always-on host (a VPS, a free worker with a WebSocket client, or
 * a spare machine) and started with plain `node`.
 *
 *   DISCORD_BOT_TOKEN=...            Bot token (Bot tab in the Developer Portal)
 *   DISCORD_CHANNEL_ID=...           Channel the bot should answer in
 *   VECNA_BRIDGE_URL=...             https://<deployment>.convex.site/discord/vecna
 *   VECNA_BRIDGE_TOKEN=...           Bridge key from Master Controls → Vecna
 *   DISCORD_OWNER_ID=...             Optional: only relay this Discord user id
 *
 * The token is read from the environment and never logged, written to disk or
 * sent anywhere except Discord's own REST host. The bridge key is only sent to
 * VECNA_BRIDGE_URL. Failed turns are logged with a status, never with secrets.
 */

import process from "node:process";

const {
  DISCORD_BOT_TOKEN,
  DISCORD_CHANNEL_ID,
  VECNA_BRIDGE_URL,
  VECNA_BRIDGE_TOKEN,
  DISCORD_OWNER_ID,
} = process.env;

/** Required settings, checked once so a typo fails loudly at startup. */
const REQUIRED = {
  DISCORD_BOT_TOKEN,
  DISCORD_CHANNEL_ID,
  VECNA_BRIDGE_URL,
  VECNA_BRIDGE_TOKEN,
};

const missing = Object.entries(REQUIRED)
  .filter(([, value]) => !value || !String(value).trim())
  .map(([name]) => name);

if (missing.length > 0) {
  console.error(`Missing environment variable(s): ${missing.join(", ")}`);
  process.exit(1);
}

/** GUILDS (1) + GUILD_MESSAGES (512) + MESSAGE_CONTENT (32768). */
const INTENTS = 1 | 512 | 32768;
const GATEWAY_URL = "wss://gateway.discord.gg/?v=10&encoding=json";
const BRIDGE_URL = String(VECNA_BRIDGE_URL).trim();
const BRIDGE_TOKEN = String(VECNA_BRIDGE_TOKEN).trim();
const CHANNEL_ID = String(DISCORD_CHANNEL_ID).trim();
const OWNER_ID = (DISCORD_OWNER_ID ?? "").trim();

/** Discord closes with these when the token/intents are wrong; retrying cannot help. */
const FATAL_CLOSE_CODES = new Set([4004, 4010, 4011, 4012, 4013, 4014]);

let socket = null;
let heartbeatTimer = null;
let sequence = null;
let reconnectAttempt = 0;
let stopping = false;

function log(message) {
  console.log(`[${new Date().toISOString()}] ${message}`);
}

function scheduleReconnect() {
  if (stopping) return;
  reconnectAttempt += 1;
  // 2s, 4s, 8s … capped at 60s, so a Discord outage never spins.
  const delay = Math.min(60_000, 2_000 * 2 ** (reconnectAttempt - 1));
  log(`Reconnecting in ${Math.round(delay / 1000)}s (attempt ${reconnectAttempt}).`);
  setTimeout(connect, delay);
}

function startHeartbeat(intervalMs) {
  if (heartbeatTimer) clearInterval(heartbeatTimer);
  heartbeatTimer = setInterval(() => {
    if (!socket || socket.readyState !== WebSocket.OPEN) return;
    socket.send(JSON.stringify({ op: 1, d: sequence }));
  }, intervalMs);
}

/** One free-text turn against Vecna; the endpoint posts the reply to Discord. */
async function forwardToVecna(content, messageId) {
  const started = Date.now();
  try {
    const response = await fetch(BRIDGE_URL, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-vecna-token": BRIDGE_TOKEN,
      },
      // `messageId` lets the endpoint dedupe: the built-in Convex listener may
      // already have answered this message, in which case it is acknowledged
      // instead of answered twice.
      body: JSON.stringify({ content, ...(messageId ? { messageId } : {}) }),
    });

    const body = await response.json().catch(() => null);
    const elapsed = Date.now() - started;

    if (!response.ok) {
      log(`Bridge refused (${response.status}): ${body?.error ?? "no detail"}`);
      return;
    }
    log(
      `Vecna ${body?.engine ?? "?"} in ${elapsed}ms` +
        ` (attempts ${body?.attempts ?? 0}, delivered ${body?.delivered ?? false})`,
    );
    if (body?.lastError) log(`Pool note: ${body.lastError}`);
  } catch (error) {
    log(`Bridge unreachable: ${error instanceof Error ? error.message : String(error)}`);
  }
}

/** Skip our own webhook posts and every other bot, so the bridge cannot loop. */
function handleMessage(message) {
  if (stopping) return;
  if (!message || message.channel_id !== CHANNEL_ID) return;
  if (message.author?.bot || message.webhook_id) return;
  if (OWNER_ID && message.author?.id !== OWNER_ID) return;

  const content = String(message.content ?? "").trim();
  if (!content) return;

  log(`Discord → Vecna (${content.length} chars) from ${message.author?.username ?? "unknown"}.`);
  void forwardToVecna(content, message.id);
}

function identify() {
  socket.send(
    JSON.stringify({
      op: 2,
      d: {
        token: DISCORD_BOT_TOKEN,
        intents: INTENTS,
        properties: { os: "linux", browser: "the-archive-relay", device: "the-archive-relay" },
      },
    }),
  );
}

function connect() {
  if (stopping) return;
  log("Connecting to the Discord gateway.");
  socket = new WebSocket(GATEWAY_URL);

  socket.addEventListener("open", () => log("Gateway socket open."));

  socket.addEventListener("message", (event) => {
    let payload;
    try {
      payload = JSON.parse(String(event.data));
    } catch {
      return;
    }

    if (typeof payload.s === "number") sequence = payload.s;

    switch (payload.op) {
      case 10: // HELLO
        startHeartbeat(payload.d.heartbeat_interval);
        identify();
        break;
      case 11: // HEARTBEAT ACK
        break;
      case 1: // Server-requested heartbeat
        socket.send(JSON.stringify({ op: 1, d: sequence }));
        break;
      case 7: // Reconnect
        log("Gateway asked for a reconnect.");
        socket.close(4000, "reconnect");
        break;
      case 0: // Dispatch
        if (payload.t === "READY") {
          reconnectAttempt = 0;
          log(`Signed in as ${payload.d?.user?.username ?? "unknown"}.`);
        } else if (payload.t === "MESSAGE_CREATE") {
          handleMessage(payload.d);
        }
        break;
      case 9: // Invalid session
        log("Invalid gateway session; re-identifying shortly.");
        setTimeout(identify, 2_000);
        break;
      default:
        break;
    }
  });

  socket.addEventListener("close", (event) => {
    if (heartbeatTimer) clearInterval(heartbeatTimer);
    heartbeatTimer = null;
    log(`Gateway closed (${event.code}${event.reason ? `: ${event.reason}` : ""}).`);
    if (FATAL_CLOSE_CODES.has(event.code)) {
      console.error(
        `Discord refused the connection with ${event.code}. Check the bot token, ` +
          "the MESSAGE_CONTENT intent and the bot's channel permissions.",
      );
      process.exit(1);
    }
    scheduleReconnect();
  });

  socket.addEventListener("error", () => {
    log("Gateway socket error.");
  });
}

function shutdown(signal) {
  stopping = true;
  log(`${signal} received; closing the relay.`);
  if (heartbeatTimer) clearInterval(heartbeatTimer);
  try {
    socket?.close(1000, "shutdown");
  } catch {
    /* already closed */
  }
  setTimeout(() => process.exit(0), 250);
}

process.on("SIGINT", () => shutdown("SIGINT"));
process.on("SIGTERM", () => shutdown("SIGTERM"));

connect();
