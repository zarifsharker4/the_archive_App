#!/usr/bin/env node
/**
 * DISCORD ↔ VECNA RELAY — the always-on listener.
 *
 * A Discord webhook can only post, so it can never deliver a channel message to
 * Vecna. This process closes that half of the loop:
 *
 *   Discord channel message
 *     → this relay (Gateway v10, MESSAGE_CONTENT intent)
 *     → POST {VECNA_BRIDGE_URL} with the bridge key
 *     → Vecna (OpenRouter pool + synced history + app context)
 *     → the `vecna` Discord webhook, posted by the Convex endpoint itself.
 *
 * Why zero dependencies: the script only needs the global `fetch` that ships
 * with Node 18+, and a WebSocket (the Node 22 global, or the optional `ws`
 * package). There is nothing to install, so it can be copied to any always-on
 * host and started with plain `node`.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * STAYING ONLINE
 *
 * This process is built to be unreachable-but-alive rather than dead:
 *
 *   • Resume, not replay. A dropped socket reconnects with op 6 and the stored
 *     session id + sequence, so messages sent during the outage are delivered.
 *   • Heartbeat ACK watchdog. If Discord stops acknowledging heartbeats the
 *     TCP socket is already a zombie; the relay drops it and resumes instead of
 *     sitting "open" forever and answering nothing. That zombie socket is the
 *     most common way a bot silently goes offline.
 *   • Connect deadline. A socket that never reaches READY is replaced after
 *     25 seconds, so a network black hole cannot hang the startup path.
 *   • Jittered exponential backoff, capped at 60 s, forever. No close code makes
 *     the process exit: a bad token is logged loudly and retried, because the
 *     fix (a pasted/rotated token) should not require a restart too. Rejected
 *     credentials retry three times a minute apart, then every five minutes, so
 *     a wrong token cannot burn the daily identify budget and stall the bridge
 *     after it is corrected.
 *   • Global rejection/exception traps. One malformed payload or a stalled
 *     fetch can never take the process down; the turn is logged and dropped.
 *   • Ordered turn queue. Bursts are answered one at a time, in order, with a
 *     bounded backlog, so a slow model call cannot fan out into a stampede.
 *   • Health surface. `RELAY_HEALTH_PORT` (or `PORT`) serves `/healthz` for a
 *     platform health check; a JSON snapshot is written to disk every 10 s; and
 *     every 20 s the relay reports liveness to the deployment
 *     (`/discord/vecna/health`), which is what Master Controls reads.
 *   • REST fallback. On a Node runtime with no WebSocket client at all, the
 *     relay polls the channel over REST instead of crashing at startup.
 *
 * Run it under the supervisor so a hard crash or a host redeploy still comes
 * back by itself:
 *
 *   node scripts/vecna-relay-supervisor.mjs
 *
 * ─────────────────────────────────────────────────────────────────────────────
 *   DISCORD_BOT_TOKEN=...            Bot token (Bot tab in the Developer Portal)
 *   DISCORD_CHANNEL_ID=...           Channel the bot should answer in
 *   VECNA_BRIDGE_URL=...             https://<deployment>.convex.site/discord/vecna
 *   VECNA_BRIDGE_TOKEN=...           Bridge key from Master Controls → Vecna
 *   DISCORD_OWNER_ID=...             Optional: only relay this Discord user id
 *   RELAY_HEALTH_PORT=...            Optional: serve /healthz on this port
 *   RELAY_HEALTH_FILE=...            Optional: where to write the JSON snapshot
 *   RELAY_RESTARTS=...               Set by the supervisor; shown in health
 *
 * The token is read from the environment and never logged, written to disk or
 * sent anywhere except Discord's own host. The bridge key is only sent to the
 * bridge endpoint. Failed turns are logged with a status, never with secrets.
 */

import { createServer } from "node:http";
import { rename, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import process from "node:process";

const RELAY_VERSION = "2.0.0";

const {
  DISCORD_BOT_TOKEN,
  DISCORD_CHANNEL_ID,
  VECNA_BRIDGE_URL,
  VECNA_BRIDGE_TOKEN,
  DISCORD_OWNER_ID,
  RELAY_HEALTH_PORT,
  RELAY_HEALTH_FILE,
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
  // The one intentional exit: nothing can run without credentials. The
  // supervisor restarts with backoff and the log states exactly what is absent.
  console.error(`Missing environment variable(s): ${missing.join(", ")}`);
  process.exit(1);
}

/** GUILDS (1) + GUILD_MESSAGES (512) + MESSAGE_CONTENT (32768). */
const INTENTS = 1 | 512 | 32768;
const GATEWAY_URL = "wss://gateway.discord.gg/?v=10&encoding=json";
const DISCORD_API = "https://discord.com/api/v10";

const BOT_TOKEN = String(DISCORD_BOT_TOKEN).trim();
const CHANNEL_ID = String(DISCORD_CHANNEL_ID).trim();
const BRIDGE_URL = String(VECNA_BRIDGE_URL).trim();
const BRIDGE_TOKEN = String(VECNA_BRIDGE_TOKEN).trim();
const OWNER_ID = (DISCORD_OWNER_ID ?? "").trim();

/** Where liveness is reported so Master Controls can see this process. */
const HEALTH_URL = (() => {
  try {
    return `${new URL(BRIDGE_URL).origin}/discord/vecna/health`;
  } catch {
    return null;
  }
})();
const HEALTH_FILE =
  (RELAY_HEALTH_FILE ?? "").trim() ||
  path.join(os.tmpdir(), "vecna-relay-health.json");

const MAX_BACKOFF_MS = 60_000;
/**
 * How long to wait after Discord rejects the credentials.
 *
 * Identifies are rate limited per day, so a wrong token retried every minute
 * would burn the budget and then keep the bridge down even after the token is
 * fixed. Five minutes is slow enough to be harmless and fast enough that a
 * pasted token takes effect without a restart.
 */
const AUTH_RETRY_MS = 300_000;
const CONNECT_DEADLINE_MS = 25_000;
const REST_POLL_MS = 7_000;
const FORWARD_TIMEOUT_MS = 120_000;
const HEALTH_REPORT_MS = 20_000;
const HEALTH_FILE_MS = 10_000;
/** Wait this many heartbeat intervals for an ACK before declaring a zombie. */
const ACK_GRACE = 2.2;
/** Discord closes with these when resume cannot work; the session is dropped. */
const NON_RESUMABLE_CODES = new Set([4004, 4006, 4007, 4009, 4010, 4011, 4012, 4013, 4014]);

const state = {
  startedAt: Date.now(),
  /** starting | connecting | online | reconnecting | polling | stopping */
  phase: "starting",
  transport: "gateway",
  sessionId: null,
  resumeUrl: null,
  seq: null,
  connectedAt: null,
  lastReadyAt: null,
  lastAckAt: null,
  lastMessageAt: null,
  lastTurnAt: null,
  lastPollAt: null,
  lastHealthReportAt: null,
  lastError: null,
  reconnects: 0,
  restarts: Number(process.env.RELAY_RESTARTS ?? 0) || 0,
  connectDeadline: null,
  /** Set when Discord refused the token/intents; cleared by READY or RESUMED. */
  authBlocked: false,
};

let botUserId = null;
let stopping = false;
let reconnectAttempt = 0;
let reconnectTimer = null;
let createSocket = null;
let healthServer = null;

function log(message) {
  console.log(`[${new Date().toISOString()}] ${message}`);
}

function describe(error) {
  if (error instanceof Error) return `${error.name}: ${error.message}`;
  if (typeof error === "string") return error;
  try {
    return JSON.stringify(error);
  } catch {
    return String(error);
  }
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function snowflake(id) {
  try {
    return BigInt(String(id));
  } catch {
    return 0n;
  }
}

// ── health snapshot ─────────────────────────────────────────────────────────

function snapshot() {
  const healthy = state.phase === "online" || state.phase === "polling";
  return {
    ok: healthy,
    service: "vecna-discord-relay",
    version: RELAY_VERSION,
    pid: process.pid,
    uptimeSeconds: Math.round((Date.now() - state.startedAt) / 1000),
    phase: state.phase,
    transport: state.transport,
    channelId: CHANNEL_ID,
    botUserId,
    session: state.sessionId ? `${state.sessionId.slice(0, 6)}…` : null,
    connectedAt: state.connectedAt,
    lastReadyAt: state.lastReadyAt,
    lastAckAt: state.lastAckAt,
    lastMessageAt: state.lastMessageAt,
    lastTurnAt: state.lastTurnAt,
    lastPollAt: state.lastPollAt,
    lastHealthReportAt: state.lastHealthReportAt,
    lastError: state.lastError,
    reconnects: state.reconnects,
    restarts: state.restarts,
    queuedTurns: turnQueue.length,
    supervised: process.env.RELAY_SUPERVISED === "1",
    bridge: BRIDGE_URL,
    node: process.version,
  };
}

async function writeHealthFile() {
  const target = HEALTH_FILE;
  const temporary = `${target}.${process.pid}.tmp`;
  try {
    await writeFile(temporary, `${JSON.stringify(snapshot(), null, 2)}\n`, "utf8");
    await rename(temporary, target);
  } catch (error) {
    // A read-only filesystem must never break the listener.
    state.lastError = `health file: ${describe(error)}`;
  }
}

function startHealthServer() {
  const port = Number((RELAY_HEALTH_PORT ?? process.env.PORT ?? "").trim());
  if (!Number.isFinite(port) || port <= 0) return;

  healthServer = createServer((request, response) => {
    const pathname = (() => {
      try {
        return new URL(request.url ?? "/", "http://localhost").pathname;
      } catch {
        return "/";
      }
    })();
    if (!["/", "/health", "/healthz", "/ready", "/status"].includes(pathname)) {
      response.writeHead(404, { "Content-Type": "application/json" });
      response.end('{"ok":false,"error":"not found"}');
      return;
    }
    // Liveness is "this process is running"; readiness is "Vecna is listening".
    // A host must not restart the container because Discord is reconnecting,
    // so only /ready reports the degraded state.
    const body = JSON.stringify(snapshot());
    const status = pathname === "/ready" && !snapshot().ok ? 503 : 200;
    response.writeHead(status, {
      "Content-Type": "application/json",
      "Cache-Control": "no-store",
    });
    response.end(body);
  });

  healthServer.on("error", (error) => {
    log(`Health endpoint could not listen on ${port}: ${describe(error)}. Continuing without it.`);
    healthServer = null;
  });

  healthServer.listen(port, "0.0.0.0", () => {
    log(`Health endpoint on http://0.0.0.0:${port}/healthz (/ready for readiness).`);
  });
}

/** Tell the deployment this process is alive; a dead relay shows as stale. */
let healthReportFailures = 0;
let lastHealthAttemptAt = 0;
async function reportHealth({ force = false } = {}) {
  if (!HEALTH_URL) return;
  if (!force && stopping) return;
  // Throttle here so callers can report freely without spamming the bridge.
  if (!force && Date.now() - lastHealthAttemptAt < HEALTH_REPORT_MS / 2) return;
  lastHealthAttemptAt = Date.now();
  const payload = {
    state: stopping ? "stopped" : state.phase,
    transport: state.transport,
    session: state.sessionId ?? undefined,
    connectedAt: state.connectedAt ?? undefined,
    reconnects: state.reconnects,
    restarts: state.restarts,
    host: os.hostname(),
    version: RELAY_VERSION,
    ...(state.lastError ? { error: state.lastError.slice(0, 200) } : {}),
  };
  try {
    const response = await fetch(HEALTH_URL, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-vecna-token": BRIDGE_TOKEN,
      },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(10_000),
    });
    if (response.ok) {
      state.lastHealthReportAt = Date.now();
      healthReportFailures = 0;
      return;
    }
    healthReportFailures += 1;
    if (healthReportFailures === 1 || healthReportFailures % 6 === 0) {
      log(`Health report refused (${response.status}); the bridge may be redeploying. Continuing.`);
    }
  } catch (error) {
    healthReportFailures += 1;
    if (healthReportFailures === 1 || healthReportFailures % 6 === 0) {
      log(`Health report failed: ${describe(error)}. Continuing.`);
    }
  }
}

// ── gateway socket ──────────────────────────────────────────────────────────

async function resolveSocketFactory() {
  if (typeof globalThis.WebSocket === "function") {
    return (url) => new globalThis.WebSocket(url);
  }
  try {
    const module = await import("ws");
    const WebSocketImpl = module.default ?? module.WebSocket;
    if (typeof WebSocketImpl === "function") {
      log("Using the optional `ws` package for the gateway socket.");
      return (url) => new WebSocketImpl(url);
    }
  } catch {
    // Not installed; the REST poller below is the fallback.
  }
  return null;
}

function extractText(data) {
  if (typeof data === "string") return data;
  if (data instanceof ArrayBuffer) return Buffer.from(data).toString("utf8");
  if (ArrayBuffer.isView(data)) {
    return Buffer.from(data.buffer, data.byteOffset, data.byteLength).toString("utf8");
  }
  return String(data ?? "");
}

function scheduleReconnect({ resume = true, immediate = false } = {}) {
  if (stopping) return;
  if (reconnectTimer) return; // one reconnect in flight, never two sockets
  reconnectAttempt += 1;
  state.reconnects += 1;
  state.phase = "reconnecting";
  const base = immediate && !state.authBlocked
    ? 500
    : Math.min(MAX_BACKOFF_MS, 1_000 * 2 ** Math.min(reconnectAttempt - 1, 6));
  // A rejected token gets three quick retries (so pasting a fresh one recovers
  // almost at once) and then a slow rhythm that cannot burn the identify quota.
  const delay = state.authBlocked
    ? reconnectAttempt <= 3
      ? 60_000
      : AUTH_RETRY_MS
    : Math.round(base + Math.random() * Math.min(1_000, base / 2));
  log(
    `Reconnecting in ${(delay / 1000).toFixed(1)}s (attempt ${reconnectAttempt}, ` +
      `${resume ? "resume" : "fresh identify"}` +
      `${state.authBlocked ? ", credentials rejected" : ""}).`,
  );
  reconnectTimer = setTimeout(() => {
    reconnectTimer = null;
    void gateway.connect({ resume });
  }, delay);
}

class Gateway {
  constructor() {
    this.socket = null;
    this.heartbeatTimer = null;
    this.heartbeatInterval = null;
    this.identified = false;
  }

  get isOpen() {
    return !!this.socket && this.socket.readyState === 1;
  }

  clearTimers() {
    if (this.heartbeatTimer) clearInterval(this.heartbeatTimer);
    this.heartbeatTimer = null;
    this.heartbeatInterval = null;
  }

  send(payload) {
    if (!this.isOpen) return false;
    try {
      this.socket.send(JSON.stringify(payload));
      return true;
    } catch (error) {
      state.lastError = `gateway send: ${describe(error)}`;
      return false;
    }
  }

  async connect({ resume = false } = {}) {
    if (stopping) return;
    if (reconnectTimer) {
      clearTimeout(reconnectTimer);
      reconnectTimer = null;
    }

    // Drop any previous socket without letting its handlers reconnect us.
    if (this.socket) {
      const previous = this.socket;
      this.socket = null;
      this.clearTimers();
      try {
        previous.close(1000, "replaced");
      } catch {
        try {
          previous.terminate?.();
        } catch {
          /* already gone */
        }
      }
    }

    state.phase = "connecting";
    state.transport = "gateway";
    state.connectDeadline = Date.now() + CONNECT_DEADLINE_MS;
    this.identified = false;

    const resuming = resume && !!state.sessionId && state.seq !== null && !!state.resumeUrl;
    const url = resuming
      ? `${state.resumeUrl.replace(/\/+$/, "")}/?v=10&encoding=json`
      : GATEWAY_URL;

    let socket;
    try {
      socket = createSocket(url);
    } catch (error) {
      state.lastError = `socket: ${describe(error)}`;
      log(`Could not open a gateway socket (${describe(error)}). Retrying.`);
      scheduleReconnect({ resume: false });
      return;
    }
    this.socket = socket;
    log(resuming ? "Reconnecting to the Discord gateway (resuming session)." : "Connecting to the Discord gateway.");

    socket.addEventListener("open", () => {
      if (this.socket !== socket) return;
      state.connectDeadline = Date.now() + CONNECT_DEADLINE_MS;
      log("Gateway socket open.");
    });

    socket.addEventListener("message", (event) => {
      if (this.socket !== socket) return;
      let payload;
      try {
        payload = JSON.parse(extractText(event.data));
      } catch {
        state.lastError = "gateway: unparseable payload (ignored)";
        return;
      }
      if (!payload || typeof payload !== "object") return;
      try {
        this.handlePayload(payload);
      } catch (error) {
        // A single bad dispatch must never kill the listener.
        state.lastError = `gateway dispatch: ${describe(error)}`;
        log(`Gateway payload failed (${describe(error)}); the connection stays up.`);
      }
    });

    socket.addEventListener("close", (event) => {
      if (this.socket !== socket) return;
      this.clearTimers();
      const code = Number(event?.code ?? 0);
      const reason = String(event?.reason ?? "");
      state.phase = "reconnecting";
      log(`Gateway closed (${code}${reason ? `: ${reason}` : ""}).`);
      if (NON_RESUMABLE_CODES.has(code)) {
        state.sessionId = null;
        state.resumeUrl = null;
        state.seq = null;
        if (code === 4004 || code === 4013 || code === 4014) state.authBlocked = true;
        if (code === 4004) {
          log("Discord rejected the bot token (4004). Fix the token — this process keeps retrying, so it recovers without a restart.");
        } else if (code === 4014 || code === 4013) {
          log("Discord refused the requested intents. Enable MESSAGE_CONTENT in the Developer Portal — retrying meanwhile.");
        } else {
          log("Discord refused the session; a fresh identity is required. Retrying.");
        }
      }
      scheduleReconnect({ resume: !NON_RESUMABLE_CODES.has(code) && !!state.sessionId });
    });

    socket.addEventListener("error", (event) => {
      if (this.socket !== socket) return;
      state.lastError = `gateway socket error${event?.message ? `: ${event.message}` : ""}`;
      log("Gateway socket error; dropping it and reconnecting.");
      this.drop("socket-error");
    });
  }

  handlePayload(payload) {
    if (typeof payload.s === "number") state.seq = payload.s;

    switch (payload.op) {
      case 10: {
        // HELLO: start beating, then identify or resume.
        const interval = Number(payload.d?.heartbeat_interval) || 41_250;
        state.lastAckAt = Date.now();
        this.startHeartbeat(interval);
        this.authenticate();
        break;
      }
      case 11: // HEARTBEAT ACK
        state.lastAckAt = Date.now();
        break;
      case 1: // Server-requested heartbeat
        this.beat();
        break;
      case 7: // Reconnect
        log("Discord asked for a reconnect.");
        this.drop("gateway-requested-reconnect");
        break;
      case 9: // Invalid session
        this.handleInvalidSession(payload.d);
        break;
      case 0: // Dispatch
        this.handleDispatch(payload);
        break;
      default:
        break;
    }
  }

  handleDispatch(payload) {
    if (payload.t === "READY") {
      const data = payload.d ?? {};
      state.sessionId = typeof data.session_id === "string" ? data.session_id : null;
      state.resumeUrl =
        typeof data.resume_gateway_url === "string" ? data.resume_gateway_url : null;
      state.connectedAt = Date.now();
      state.lastReadyAt = Date.now();
      state.lastAckAt = Date.now();
      state.phase = "online";
      state.transport = "gateway";
      state.connectDeadline = null;
      state.lastError = null;
      state.authBlocked = false;
      reconnectAttempt = 0;
      this.identified = true;
      botUserId = data.user?.id ?? botUserId;
      log(
        `Signed in as ${data.user?.username ?? "unknown"}${data.user?.id ? ` (${data.user.id})` : ""}; listening on channel ${CHANNEL_ID}.`,
      );
      void reportHealth();
      return;
    }

    if (payload.t === "RESUMED") {
      state.connectedAt = Date.now();
      state.lastReadyAt = Date.now();
      state.lastAckAt = Date.now();
      state.phase = "online";
      state.connectDeadline = null;
      state.lastError = null;
      state.authBlocked = false;
      reconnectAttempt = 0;
      this.identified = true;
      log("Gateway session resumed; missed messages are being replayed.");
      void reportHealth();
      return;
    }

    if (payload.t === "MESSAGE_CREATE") {
      handleMessage(payload.d, "gateway");
    }
  }

  handleInvalidSession(resumable) {
    this.clearTimers();
    state.phase = "reconnecting";
    if (resumable === true && state.sessionId) {
      log("Gateway session went invalid; resuming in a moment.");
      setTimeout(() => {
        if (!stopping) void this.connect({ resume: true });
      }, 1_200 + Math.random() * 1_800);
      return;
    }
    state.sessionId = null;
    state.resumeUrl = null;
    state.seq = null;
    log("Gateway session expired; identifying fresh in a moment.");
    setTimeout(() => {
      if (!stopping) void this.connect({ resume: false });
    }, 1_200 + Math.random() * 2_800);
  }

  authenticate() {
    if (state.sessionId && state.seq !== null && state.resumeUrl) {
      log("Resuming the previous gateway session.");
      this.send({
        op: 6,
        d: { token: BOT_TOKEN, session_id: state.sessionId, seq: state.seq },
      });
      return;
    }
    log("Identifying with Discord.");
    this.send({
      op: 2,
      d: {
        token: BOT_TOKEN,
        intents: INTENTS,
        // Presence is what makes Vecna read as *Online* in the member list
        // instead of a grey dot that looks offline between messages. It is
        // re-sent on every fresh identify, so a reconnect restores it.
        presence: {
          since: null,
          activities: [{ name: "the dark", type: 0 }],
          status: "online",
          afk: false,
        },
        properties: {
          os: process.platform,
          browser: "the-archive-relay",
          device: "the-archive-relay",
        },
      },
    });
  }

  startHeartbeat(interval) {
    this.clearTimers();
    this.heartbeatInterval = interval;
    this.heartbeatTimer = setInterval(() => this.beat(), interval);
    // Discord wants the first beat after a random fraction of the interval.
    setTimeout(() => this.beat(), Math.random() * interval);
  }

  beat() {
    if (!this.isOpen) return;
    if (state.lastAckAt === null) state.lastAckAt = Date.now();
    this.send({ op: 1, d: state.seq });
  }

  /** Replace a half-dead connection. Never exits, always reschedules. */
  drop(reason) {
    if (stopping) return;
    state.lastError = reason;
    state.phase = "reconnecting";
    log(`Dropping the gateway connection (${reason}).`);
    const resumable = !!state.sessionId;
    const socket = this.socket;
    this.clearTimers();
    if (socket) {
      try {
        socket.close(4000, String(reason).slice(0, 100));
      } catch {
        try {
          socket.terminate?.();
        } catch {
          /* already closed */
        }
      }
    }
    scheduleReconnect({ resume: resumable, immediate: true });
  }

  close() {
    this.clearTimers();
    const socket = this.socket;
    this.socket = null;
    if (socket) {
      try {
        socket.close(1000, "shutdown");
      } catch {
        /* already closed */
      }
    }
  }
}

const gateway = new Gateway();

/**
 * The liveness watchdog.
 *
 * Heartbeats are the only proof that Discord is still listening. If the ACK
 * stops arriving the socket is a zombie: it looks open, accepts our beats and
 * delivers nothing. Replacing it is what keeps Vecna "online" instead of
 * quietly deaf.
 */
function watchdog() {
  if (stopping) return;
  const now = Date.now();

  if (
    state.phase === "connecting" &&
    state.connectDeadline !== null &&
    now > state.connectDeadline
  ) {
    gateway.drop("connect-timeout");
    return;
  }

  if (state.phase === "online" && gateway.heartbeatInterval) {
    const last = state.lastAckAt ?? now;
    if (now - last > gateway.heartbeatInterval * ACK_GRACE) {
      gateway.drop("heartbeat-unacknowledged");
    }
  }
}

// ── REST fallback ───────────────────────────────────────────────────────────

/**
 * A runtime with no WebSocket client (Node 20 without `ws`, a locked-down
 * sandbox) must not crash-loop. Polling the channel reaches the same endpoint
 * with the same dedupe, just with a few seconds of latency.
 */
async function runRestPoller(reason) {
  state.transport = "rest";
  state.phase = "polling";
  log(
    `No WebSocket client available (${reason}); polling the channel over REST every ` +
      `${REST_POLL_MS / 1000}s instead. The relay stays online either way.`,
  );

  let cursor = null;
  let failures = 0;

  const call = async (pathname) => {
    const response = await fetch(`${DISCORD_API}${pathname}`, {
      headers: { Authorization: `Bot ${BOT_TOKEN}`, Accept: "application/json" },
      signal: AbortSignal.timeout(15_000),
    });
    if (response.status === 429) {
      const body = await response.json().catch(() => null);
      const wait = Math.max(750, Number(body?.retry_after ?? 1) * 1_000 + 250);
      log(`Discord rate-limited the poller; waiting ${Math.round(wait)}ms.`);
      await sleep(wait);
      throw new Error("rate-limited");
    }
    if (!response.ok) {
      throw new Error(
        `Discord answered HTTP ${response.status}${response.status === 401 ? " (check the bot token)" : response.status === 403 ? " (give the bot View Channel + Read Message History)" : ""}`,
      );
    }
    return await response.json();
  };

  while (!stopping) {
    const started = Date.now();
    try {
      if (!cursor) {
        const latest = await call(`/channels/${CHANNEL_ID}/messages?limit=1`);
        if (Array.isArray(latest) && latest[0]?.id) cursor = String(latest[0].id);
        state.phase = "polling";
        state.lastError = null;
        log(`Primed the REST poller at ${cursor ?? "the channel start"}; new messages are answered from here.`);
      } else {
        const batch = await call(`/channels/${CHANNEL_ID}/messages?limit=50&after=${cursor}`);
        const ordered = Array.isArray(batch)
          ? [...batch].sort((left, right) =>
              snowflake(left?.id) < snowflake(right?.id)
                ? -1
                : snowflake(left?.id) > snowflake(right?.id)
                  ? 1
                  : 0,
            )
          : [];
        for (const message of ordered) {
          if (message?.id) cursor = String(message.id);
          handleMessage(message, "rest");
        }
        state.lastPollAt = Date.now();
        state.lastError = null;
        state.phase = "polling";
      }
      failures = 0;
      void reportHealth();
    } catch (error) {
      failures += 1;
      const detail = describe(error);
      if (!detail.includes("rate-limited")) {
        state.lastError = `rest poll: ${detail}`;
        if (failures === 1 || failures % 10 === 0) {
          log(`REST poll failed (${failures}): ${detail}. Retrying — the relay never exits.`);
        }
      }
      const wait = detail.includes("HTTP 401") || detail.includes("HTTP 403") ? 60_000 : 5_000;
      await sleep(wait);
      continue;
    }
    await sleep(Math.max(1_000, REST_POLL_MS - (Date.now() - started)));
  }
}

// ── Discord → Vecna ─────────────────────────────────────────────────────────

const seenIds = new Set();
const turnQueue = [];
let working = false;

function remember(messageId) {
  if (!messageId) return true;
  if (seenIds.has(messageId)) return false;
  seenIds.add(messageId);
  if (seenIds.size > 1_000) {
    const oldest = seenIds.values().next().value;
    if (oldest !== undefined) seenIds.delete(oldest);
  }
  return true;
}

/** Skip our own posts and every other bot, so the bridge cannot loop. */
function handleMessage(message, source) {
  if (stopping || !message) return;
  if (message.channel_id && String(message.channel_id) !== CHANNEL_ID) return;
  if (message.author?.bot || message.webhook_id) return;
  if (botUserId && message.author?.id === botUserId) return;
  if (OWNER_ID && message.author?.id !== OWNER_ID) return;

  const content = String(message.content ?? "").trim();
  if (!content) return;
  if (!remember(message.id)) return;

  state.lastMessageAt = Date.now();
  log(
    `Discord → Vecna via ${source} (${content.length} chars from ` +
      `${message.author?.username ?? "unknown"}${message.id ? ` · ${message.id}` : ""}).`,
  );
  queueTurn(content, message.id);
}

function queueTurn(content, messageId) {
  if (turnQueue.length >= 200) {
    const dropped = turnQueue.shift();
    log(`Turn queue is full; dropped the oldest turn${dropped?.messageId ? ` (${dropped.messageId})` : ""}.`);
  }
  turnQueue.push({ content, messageId });
  void drainTurns();
}

/** One turn at a time, in order: shared history stays coherent under bursts. */
async function drainTurns() {
  if (working) return;
  working = true;
  try {
    while (turnQueue.length > 0 && !stopping) {
      const turn = turnQueue.shift();
      await forwardToVecna(turn.content, turn.messageId);
    }
  } finally {
    working = false;
  }
}

/** One free-text turn against Vecna; the endpoint posts the reply to Discord. */
async function forwardToVecna(content, messageId) {
  const attempts = 3;
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    const started = Date.now();
    try {
      const response = await fetch(BRIDGE_URL, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-vecna-token": BRIDGE_TOKEN,
          "User-Agent": `the-archive-vecna-relay/${RELAY_VERSION}`,
        },
        // `messageId` lets the endpoint dedupe: the built-in Convex listener may
        // already have answered this message, in which case it is acknowledged
        // instead of answered twice.
        body: JSON.stringify({ content, ...(messageId ? { messageId } : {}) }),
        signal: AbortSignal.timeout(FORWARD_TIMEOUT_MS),
      });

      const body = await response.json().catch(() => null);
      const elapsed = Date.now() - started;

      if (response.ok) {
        state.lastTurnAt = Date.now();
        state.lastError = null;
        log(
          `Vecna ${body?.engine ?? "?"} in ${elapsed}ms` +
            ` (attempts ${body?.attempts ?? 0}, delivered ${body?.delivered ?? false}` +
            `${body?.duplicate ? ", duplicate" : ""}).`,
        );
        if (body?.lastError) log(`Pool note: ${String(body.lastError).slice(0, 200)}`);
        return;
      }

      const retryable = response.status === 429 || response.status >= 500;
      if (retryable && attempt < attempts) {
        const wait = Math.round(
          Math.max(1_000, Number(body?.retry_after ?? body?.retryAfter ?? 0) * 1_000) +
            Math.random() * 500,
        );
        log(`Bridge answered ${response.status}; retrying in ${(wait / 1_000).toFixed(1)}s (${attempt}/${attempts}).`);
        await sleep(wait);
        continue;
      }

      log(`Bridge refused (${response.status}): ${body?.error ?? "no detail"}`);
      return;
    } catch (error) {
      const detail = describe(error);
      state.lastError = `bridge: ${detail}`;
      if (attempt >= attempts) {
        log(`Bridge unreachable after ${attempts} attempts: ${detail}. The next Discord message will retry.`);
        return;
      }
      log(`Bridge unreachable (${attempt}/${attempts}): ${detail}. Retrying.`);
      await sleep(1_500 * attempt);
    }
  }
}

// ── process lifecycle ───────────────────────────────────────────────────────

function shutdown(signal) {
  if (stopping) return;
  stopping = true;
  state.phase = "stopping";
  log(`${signal} received; closing the relay.`);
  gateway.close();
  if (reconnectTimer) clearTimeout(reconnectTimer);
  reconnectTimer = null;
  void writeHealthFile();
  if (healthServer) {
    try {
      healthServer.close();
    } catch {
      /* not listening */
    }
  }
  // Tell the deployment this was a clean stop, so the console says "not
  // running" immediately instead of ageing out a heartbeat for 90 seconds.
  void reportHealth({ force: true });
  setTimeout(() => process.exit(0), 700);
}

process.on("SIGINT", () => shutdown("SIGINT"));
process.on("SIGTERM", () => shutdown("SIGTERM"));
process.on("SIGHUP", () => log("SIGHUP received; staying online."));

// A single bad payload, a DNS blip or a rejected promise must never kill the
// listener. Log it, keep the socket, and let the watchdog heal anything worse.
process.on("unhandledRejection", (reason) => {
  state.lastError = `unhandled rejection: ${describe(reason)}`;
  log(`Unhandled rejection (ignored, the relay stays online): ${describe(reason)}`);
});
process.on("uncaughtException", (error) => {
  state.lastError = `uncaught exception: ${describe(error)}`;
  log(`Uncaught exception (recovering): ${describe(error)}`);
  try {
    gateway.drop("uncaught-exception");
  } catch {
    /* nothing left to drop */
  }
});

async function main() {
  log(
    `Vecna relay ${RELAY_VERSION} starting (node ${process.version}, pid ${process.pid}` +
      `${process.env.RELAY_SUPERVISED === "1" ? ", supervised" : ", unsupervised"}` +
      `${state.restarts > 0 ? `, restart #${state.restarts}` : ""}).`,
  );
  log(`Bridge ${BRIDGE_URL} · channel ${CHANNEL_ID} · health file ${HEALTH_FILE}.`);

  startHealthServer();
  void writeHealthFile();
  setInterval(() => void writeHealthFile(), HEALTH_FILE_MS).unref?.();
  setInterval(() => void reportHealth(), HEALTH_REPORT_MS);
  setInterval(watchdog, 5_000);
  void reportHealth();

  const factory = await resolveSocketFactory();
  if (!factory) {
    await runRestPoller("WebSocket is unavailable on this Node version");
    return;
  }
  createSocket = factory;
  await gateway.connect({ resume: false });
}

void main().catch((error) => {
  // Even a failed startup keeps the process alive so the supervisor's restart
  // budget is not burned by a transient DNS failure.
  state.lastError = `startup: ${describe(error)}`;
  log(`Startup failed (${describe(error)}); retrying the gateway.`);
  scheduleReconnect({ resume: false });
});
