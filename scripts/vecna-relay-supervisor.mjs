#!/usr/bin/env node
/**
 * VECNA RELAY SUPERVISOR — the process that makes the relay unkillable.
 *
 * The relay already reconnects itself, so this is the second line of defence
 * for the things a process cannot survive: an OOM kill, a host redeploy, an
 * unhandled runtime crash, a `kill -9`, or a bad environment on boot. It runs
 * the relay as a child, forwards its output, and restarts it whenever it exits.
 *
 *   node scripts/vecna-relay-supervisor.mjs
 *
 * Behaviour:
 *   • Restart on every exit, with jittered exponential backoff (1 s → 60 s).
 *   • A child that stayed up for five minutes resets the backoff, so a nightly
 *     redeploy costs one second, not a minute.
 *   • SIGINT/SIGTERM/SIGHUP are forwarded so a host stop is a clean shutdown,
 *     and a child that ignores SIGTERM is killed after ten seconds.
 *   • The supervisor never exits on a child failure, and never exits on its own
 *     unhandled rejection. Only a signal stops it.
 *   • Restart count is passed to the relay as RELAY_RESTARTS and appears in the
 *     health snapshot Master Controls reads.
 *
 * Zero dependencies: only Node built-ins.
 *
 * On a VPS, run this under systemd so even the supervisor comes back:
 * see `deploy/vecna-relay/vecna-relay.service`.
 */

import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const RELAY_SCRIPT = path.resolve(
  (process.env.RELAY_SCRIPT ?? "").trim() || path.join(HERE, "discord-vecna-relay.mjs"),
);

const MAX_DELAY_MS = 60_000;
const INITIAL_DELAY_MS = 1_000;
/** Uptime that counts as "healthy" and resets the backoff. */
const STABLE_MS = 5 * 60_000;
/** How long a stopping child gets before SIGKILL. */
const STOP_GRACE_MS = 10_000;

let child = null;
let restarts = 0;
let delay = INITIAL_DELAY_MS;
let startedAt = 0;
let restartTimer = null;
let stopping = false;

function log(message) {
  console.log(`[supervisor ${new Date().toISOString()}] ${message}`);
}

function scheduleRestart() {
  if (stopping || restartTimer) return;
  const jittered = Math.round(delay + Math.random() * Math.min(1_000, delay / 2));
  log(`Restarting the relay in ${(jittered / 1_000).toFixed(1)}s.`);
  restartTimer = setTimeout(() => {
    restartTimer = null;
    start();
  }, jittered);
}

function start() {
  if (stopping) return;
  if (!existsSync(RELAY_SCRIPT)) {
    log(`Relay script not found at ${RELAY_SCRIPT}. Set RELAY_SCRIPT to its path.`);
    delay = MAX_DELAY_MS;
    scheduleRestart();
    return;
  }

  startedAt = Date.now();
  log(`Starting the Vecna relay${restarts > 0 ? ` (restart #${restarts})` : ""}.`);

  try {
    child = spawn(process.execPath, [RELAY_SCRIPT], {
      stdio: ["ignore", "pipe", "pipe"],
      env: {
        ...process.env,
        RELAY_SUPERVISED: "1",
        RELAY_RESTARTS: String(restarts),
      },
    });
  } catch (error) {
    log(`Could not spawn the relay: ${error instanceof Error ? error.message : String(error)}`);
    child = null;
    delay = Math.min(MAX_DELAY_MS, delay * 2);
    scheduleRestart();
    return;
  }

  child.stdout?.on("data", (chunk) => process.stdout.write(chunk));
  child.stderr?.on("data", (chunk) => process.stderr.write(chunk));

  child.on("error", (error) => {
    log(`Relay process error: ${error instanceof Error ? error.message : String(error)}`);
  });

  child.on("exit", (code, signal) => {
    const uptime = Date.now() - startedAt;
    child = null;
    if (stopping) {
      log("Relay stopped.");
      return;
    }

    restarts += 1;
    if (uptime >= STABLE_MS) {
      delay = INITIAL_DELAY_MS;
      log(
        `Relay exited (${code ?? signal ?? "unknown"}) after ${Math.round(uptime / 1_000)}s of uptime; ` +
          "restarting immediately.",
      );
    } else {
      delay = Math.min(MAX_DELAY_MS, Math.max(INITIAL_DELAY_MS, delay * 2));
      log(
        `Relay exited (${code ?? signal ?? "unknown"}) after ${Math.round(uptime / 1_000)}s; ` +
          `backing off before restart.`,
      );
    }
    scheduleRestart();
  });
}

function shutdown(signal) {
  if (stopping) return;
  stopping = true;
  log(`${signal} received; stopping the relay.`);
  if (restartTimer) clearTimeout(restartTimer);
  restartTimer = null;

  const running = child;
  if (!running) {
    process.exit(0);
    return;
  }

  try {
    running.kill("SIGTERM");
  } catch {
    /* already gone */
  }

  const force = setTimeout(() => {
    try {
      running.kill("SIGKILL");
    } catch {
      /* already gone */
    }
    process.exit(0);
  }, STOP_GRACE_MS);

  running.once("exit", () => {
    clearTimeout(force);
    process.exit(0);
  });
}

process.on("SIGINT", () => shutdown("SIGINT"));
process.on("SIGTERM", () => shutdown("SIGTERM"));
process.on("SIGHUP", () => shutdown("SIGHUP"));

process.on("unhandledRejection", (reason) => {
  log(`Unhandled rejection in the supervisor (continuing): ${String(reason)}`);
});
process.on("uncaughtException", (error) => {
  log(`Uncaught exception in the supervisor (continuing): ${error?.message ?? String(error)}`);
});

log(`Supervising ${RELAY_SCRIPT}.`);
start();
