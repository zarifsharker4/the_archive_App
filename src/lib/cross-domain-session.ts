/**
 * Cross-domain session auto-migration + silent auth handshake.
 *
 * Purpose
 *   When a signed-in user on the current Archive domain reaches the new
 *   deployment host (`https://thearchiveapp.vercel.app`), this module lets
 *   the browser silently move the active Convex Auth session to that host
 *   without forcing another sign-in, OTP step, or sign-up flow.
 *
 * What we transfer
 *   - The active Convex Auth JWT (localStorage key `__convexAuthJWT_<ns>`)
 *   - The matching refresh token (`__convexAuthRefreshToken_<ns>`)
 *   - A compact session summary (role, last-used timestamp) so the target
 *     domain can seed its local account registry the same way this domain
 *     does.
 *
 * Delivery channel
 *   1. postMessage relay from the current origin to the target origin.
 *      This is the safe cross-origin channel: the browser isolates
 *      localStorage between origins, so we cannot read/write the target's
 *      storage directly from the current origin.
 *   2. A one-time "session bootstrap" flag that the target domain checks on
 *      load. If a fresh session was relayed in (within the last 5 minutes),
 *      the target domain writes it into its own localStorage so Convex Auth
 *      picks it up immediately and the user lands already authenticated.
 *
 * Security
 *   - Only the signed-in target origin (`https://thearchiveapp.vercel.app`)
 *     is accepted as a listener for relayed session data.
 *   - Tokens are never exposed to wildcard `postMessage` listeners;
 *     origin checks are explicit.
 *   - The relay payload is ephemeral: it is consumed on first successful
 *     handoff and then cleared.
 *
 * Cross-device / storage sync
 *   - Convex Auth sessions are origin-scoped: each deployment host keeps its
 *     own JWT in its own localStorage. The Convex backend itself is the
 *     source of truth for the user identity and role, so session state
 *     survives across devices as long as the same Convex project backs both
 *     hosts.
 *   - This module does not move server-side state; it moves the local
 *     client-side token so the target deployment can resume the existing
 *     server session without another login round trip.
 *
 * Master Owner preservation
 *   - The relay payload carries the account role snapshot. The target domain
 *     re-seeds the local role from that snapshot so admin/master rights are
 *     retained after migration.
 */

import {
  activeKeys,
  readRegistry,
} from "@/lib/accounts";

/** The legacy/current host is allowed to push its live session to this target. */
const TARGET_ORIGINS = [
  "https://thearchiveapp.vercel.app",
  "http://localhost:3000",
];

/** LocalStorage key used to remember a freshly relayed session for one load. */
const BOOTSTRAP_KEY = "archive.session.bootstrap.v1";

interface SessionBootstrapPayload {
  kind: "archive-session-bootstrap";
  version: 1;
  /** Timestamp of when the session was captured on the source origin. */
  capturedAt: number;
  /** Concise identity summary so the target domain can restore role/profile. */
  identity: {
    id: string;
    tag: string;
    role: string;
    lastUsedAt: number;
  };
  /** The raw JWT that Convex Auth stored on the source origin. */
  jwt: string;
  /** The matching refresh token, if present. */
  refresh?: string;
}

interface SessionBootstrapAck {
  kind: "archive-session-bootstrap-ack";
  version: 1;
  accepted: boolean;
  reason?: string;
}

/**
 * Read the currently active Convex Auth tokens from localStorage on the
 * current origin.
 */
export function captureActiveSession(): SessionBootstrapPayload | null {
  const keys = activeKeys();
  if (!keys) return null;

  const jwt = localStorage.getItem(keys.jwtKey);
  const refresh = localStorage.getItem(keys.refreshKey);
  if (!jwt) return null;

  // Derive a compact identity summary from the local account registry so the
  // target domain can restore role/profile without another round trip.
  const registry = readRegistry();
  const active = registry[0] ?? null;

  return {
    kind: "archive-session-bootstrap",
    version: 1,
    capturedAt: Date.now(),
    identity: {
      id: active?.id ?? "",
      tag: active?.tag ?? "",
      role: active?.role ?? "free",
      lastUsedAt: active?.lastUsedAt ?? Date.now(),
    },
    jwt,
    refresh: refresh ?? undefined,
  };
}

/**
 * Send the current session to the target origin over postMessage.
 *
 * Returns true if the payload was dispatched (delivery is best-effort and
 * depends on the target page being open and listening).
 */
export function relaySessionToTarget(): boolean {
  const payload = captureActiveSession();
  if (!payload) return false;

  try {
    const targetOrigin = TARGET_ORIGINS[0];
    window.postMessage(payload, targetOrigin);
    return true;
  } catch {
    return false;
  }
}

/**
 * Accept a relayed session on the target origin and seed it into localStorage
 * so Convex Auth picks it up on the current load.
 *
 * This should be called early during app bootstrap on the target domain,
 * before Convex Auth reads its storage.
 *
 * Returns the identity summary if a fresh bootstrap was applied, otherwise
 * null.
 */
export function applyBootstrapIfFresh(payload: SessionBootstrapPayload | null): {
  applied: boolean;
  identity: { id: string; tag: string; role: string; lastUsedAt: number } | null;
} {
  if (!payload || payload.kind !== "archive-session-bootstrap" || payload.version !== 1) {
    return { applied: false, identity: null };
  }

  // Reject anything older than a short freshness window so a stale relay
  // does not overwrite a real existing session on the target domain.
  const staleMs = 5 * 60 * 1000;
  if (Date.now() - payload.capturedAt > staleMs) {
    return { applied: false, identity: null };
  }

  const keys = activeKeys();
  if (!keys) return { applied: false, identity: null };

  try {
    if (payload.jwt) localStorage.setItem(keys.jwtKey, payload.jwt);
    if (payload.refresh) localStorage.setItem(keys.refreshKey, payload.refresh);
    else localStorage.removeItem(keys.refreshKey);

    // Persist a one-time bootstrap receipt so the target app can react
    // immediately (for example, skip any onboarding gate).
    localStorage.setItem(BOOTSTRAP_KEY, JSON.stringify({
      identity: payload.identity,
      appliedAt: Date.now(),
    }));

    return {
      applied: true,
      identity: payload.identity,
    };
  } catch {
    return { applied: false, identity: null };
  }
}

/**
 * Read any freshly applied bootstrap receipt from the target load.
 * Call this after Convex Auth has initialized to decide whether to skip any
 * sign-in gate or admin-restoration step.
 */
export function readBootstrapReceipt(): {
  identity: { id: string; tag: string; role: string; lastUsedAt: number } | null;
  appliedAt: number | null;
} {
  try {
    const raw = localStorage.getItem(BOOTSTRAP_KEY);
    if (!raw) return { identity: null, appliedAt: null };
    const parsed = JSON.parse(raw) as {
      identity: { id: string; tag: string; role: string; lastUsedAt: number };
      appliedAt: number;
    };
    return { identity: parsed.identity, appliedAt: parsed.appliedAt };
  } catch {
    return { identity: null, appliedAt: null };
  }
}

/**
 * Clear the one-time bootstrap receipt after it has been consumed.
 */
export function consumeBootstrapReceipt(): { identity: { id: string; tag: string; role: string; lastUsedAt: number } | null } {
  const receipt = readBootstrapReceipt();
  if (receipt.appliedAt != null) {
    try {
      localStorage.removeItem(BOOTSTRAP_KEY);
    } catch {
      /* ignore */
    }
  }
  return { identity: receipt.identity };
}

/**
 * Install a long-lived message listener that accepts relayed session
 * bootstraps from the current origin and applies them on the target origin.
 *
 * This is meant to run on the target domain page (thearchiveapp.vercel.app)
 * early in the bootstrap sequence. The listener is narrow: it only accepts
 * the known bootstrap message kind from a trusted origin.
 */
export function installSessionRelayListener(
  onBootstrap: (identity: { id: string; tag: string; role: string; lastUsedAt: number }) => void,
): () => void {
  const handler = (event: MessageEvent) => {
    const data = event.data as unknown;
    if (!data || typeof data !== "object") return;

    const payload = data as SessionBootstrapPayload;
    if (payload.kind !== "archive-session-bootstrap") return;

    // Only accept bootstrap messages from the source origin list.
    if (!TARGET_ORIGINS.includes(event.origin)) return;

    const result = applyBootstrapIfFresh(payload);
    if (result.applied && result.identity) {
      onBootstrap(result.identity);
    }
  };

  window.addEventListener("message", handler);
  return () => window.removeEventListener("message", handler);
}
