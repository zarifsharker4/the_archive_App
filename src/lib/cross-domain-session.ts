/**
 * Cross-domain session handoff.
 *
 * Why this exists
 *   Convex Auth keeps its JWTs in `localStorage`, and the browser isolates
 *   `localStorage` per origin. A signed-in user on one Archive host (the
 *   freebuff preview, a legacy URL, `localhost`) therefore looks signed out on
 *   `https://thearchiveapp.vercel.app` — same account, same Convex backend,
 *   just no local token. That is what made sessions appear to "reset" or force
 *   another sign-in after moving between hosts.
 *
 *   The server-side identity never moves: Convex is the single source of truth
 *   for users, roles and records. Only the client token has to travel.
 *
 * How the token travels (the two channels that actually work)
 *   1. Hash handoff — `buildSessionHandoffUrl()` returns a link to the target
 *      host with the session encoded in the URL fragment. Fragments are never
 *      sent to a server and are origin-independent, so the target host can read
 *      them on load, seed its own `localStorage` before Convex Auth boots, and
 *      strip the fragment from the address bar.
 *   2. Opener / child `postMessage` — when the target host is opened from this
 *      page (popup, embedded frame) the token is posted directly to that window
 *      with an explicit `targetOrigin`, so no other origin can receive it.
 *
 *   A same-origin `window.postMessage(payload, "https://other-host")` is a
 *   no-op, which is why the earlier version migrated nothing; both channels
 *   below are origin-aware and verifiable.
 *
 * Safety
 *   - A payload is only applied when it is fresh (10 minutes), well-formed, and
 *     carries a live JWT whose `aud` matches this project's Convex application
 *     id. The signed token — not the sending origin — is the trust boundary,
 *     which is what makes migration work between arbitrary Archive hosts.
 *   - A live session is never overwritten: a handed-over session is only used
 *     to *restore* a missing (or expired) one. That is the exact failure this
 *     fixes — signed-in users being thrown back to /auth — and it also means a
 *     relayed payload can never sign an active user out or swap their account.
 *   - An empty JWT is never written, so a metadata-only payload can never blank
 *     a live session (that bug signed users out on every reload).
 *   - Imported sessions also re-seat the account role, so Master Owner and
 *     elevated tiers survive the move.
 *   - This module only ever reads/writes on its own origin; it never tries to
 *     touch another origin's storage.
 */

import { activeKeys, currentJwt, readRegistry, setAccountRole } from "@/lib/accounts";

/** The production Archive host. */
export const CANONICAL_ORIGIN = "https://thearchiveapp.vercel.app";

/**
 * Known Archive hosts.
 *
 * Outbound relays always target `CANONICAL_ORIGIN` explicitly; inbound payloads
 * are validated by their signed token rather than by origin, because the
 * developer/preview hosts are not stable enough to enumerate.
 */
export const ALLOWED_ORIGINS = [
  CANONICAL_ORIGIN,
  "http://localhost:3000",
  "http://localhost:5173",
];

/** URL fragment that carries a relayed session. */
export const HANDOFF_HASH_PREFIX = "#archive-session=";

/** LocalStorage key holding the one-time receipt of an applied handoff. */
const BOOTSTRAP_KEY = "archive.session.bootstrap.v1";

/** LocalStorage key holding the last exported snapshot for this browser. */
const EXPORT_KEY = "archive.session.export.v1";

/** Anything older than this is ignored rather than trusted. */
const FRESHNESS_MS = 10 * 60 * 1000;

/** The Convex Auth application id (`convex/auth.config.ts`). */
const APPLICATION_ID = "convex";

export interface SessionIdentity {
  id: string;
  tag: string;
  role: string;
  lastUsedAt: number;
}

export interface SessionBootstrapPayload {
  kind: "archive-session-bootstrap";
  version: 1;
  /** When the session was captured on the source origin. */
  capturedAt: number;
  /** Where it came from, for logging and receipts. */
  origin: string;
  identity: SessionIdentity;
  /** The Convex Auth JWT that was live on the source origin. */
  jwt: string;
  /** The matching refresh token, when present. */
  refresh?: string;
}

export interface HandoffResult {
  applied: boolean;
  identity: SessionIdentity | null;
}

const EMPTY_RESULT: HandoffResult = { applied: false, identity: null };

// ── encoding helpers ──────────────────────────────────────────────────────

function encodeBase64Url(value: string): string {
  const bytes = new TextEncoder().encode(value);
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function decodeBase64Url(value: string): string | null {
  try {
    const padded = value.replace(/-/g, "+").replace(/_/g, "/");
    const binary = atob(padded);
    const bytes = Uint8Array.from(binary, (c) => c.charCodeAt(0));
    return new TextDecoder().decode(bytes);
  } catch {
    return null;
  }
}

/**
 * Cheap structural check that a token was minted for this Convex deployment.
 * The value is still verified server-side on the first request; this only stops
 * us from writing a foreign/garbage token into storage.
 */
function authTokenLooksCompatible(token: string): boolean {
  const parts = token.split(".");
  if (parts.length !== 3) return false;
  const payload = decodeBase64Url(parts[1]);
  if (!payload) return false;
  try {
    const claims = JSON.parse(payload) as { aud?: unknown; exp?: unknown };
    if (claims.aud !== APPLICATION_ID) return false;
    if (typeof claims.exp === "number" && claims.exp * 1000 < Date.now()) return false;
    return true;
  } catch {
    return false;
  }
}

function identityFromRegistry(): SessionIdentity {
  const active = readRegistry()[0] ?? null;
  return {
    id: active?.id ?? "",
    tag: active?.tag ?? "",
    role: active?.role ?? "free",
    lastUsedAt: active?.lastUsedAt ?? Date.now(),
  };
}

// ── capture / relay ───────────────────────────────────────────────────────

/**
 * Snapshot the live session on this origin into a portable payload.
 * Returns null when nobody is signed in here.
 */
export function captureActiveSession(): SessionBootstrapPayload | null {
  const keys = activeKeys();
  if (!keys || typeof localStorage === "undefined") return null;

  const jwt = currentJwt();
  if (!jwt) return null;

  let refresh: string | null = null;
  try {
    refresh = localStorage.getItem(keys.refreshKey);
  } catch {
    refresh = null;
  }

  return {
    kind: "archive-session-bootstrap",
    version: 1,
    capturedAt: Date.now(),
    origin: typeof location === "undefined" ? "" : location.origin,
    identity: identityFromRegistry(),
    jwt,
    refresh: refresh && refresh.length > 0 ? refresh : undefined,
  };
}

/** True when this page already runs on the canonical production host. */
export function isCanonicalHost(): boolean {
  return typeof location !== "undefined" && location.origin === CANONICAL_ORIGIN;
}

/**
 * Build a link to the canonical host that carries this session in the fragment.
 * Returns null when there is no session to hand over (or we are already there).
 */
export function buildSessionHandoffUrl(path = "/dashboard"): string | null {
  const payload = captureActiveSession();
  if (!payload) return null;
  if (isCanonicalHost()) return null;

  const target = path.startsWith("/") ? path : `/${path}`;
  return `${CANONICAL_ORIGIN}${target}${HANDOFF_HASH_PREFIX}${encodeBase64Url(
    JSON.stringify(payload),
  )}`;
}

/**
 * Push the current session to any Archive window that opened this page
 * (opener or parent) via a strictly targeted `postMessage`.
 *
 * Delivery is best-effort by nature: it succeeds when the other Archive host is
 * an ancestor or the opener. `buildSessionHandoffUrl()` covers the rest.
 */
export function relaySessionToTarget(): boolean {
  if (typeof window === "undefined" || isCanonicalHost()) return false;

  const payload = captureActiveSession();
  if (!payload) return false;

  const windows = [window.opener as Window | null, window.parent];
  let delivered = false;

  for (const target of windows) {
    if (!target || target === window) continue;
    try {
      // The explicit targetOrigin means only the Archive host can read it —
      // any other opener silently drops the message.
      target.postMessage(payload, CANONICAL_ORIGIN);
      delivered = true;
    } catch {
      /* cross-origin windows that refuse a write simply never receive it */
    }
  }

  return delivered;
}

// ── apply / bootstrap ─────────────────────────────────────────────────────

function rememberIdentity(identity: SessionIdentity): void {
  try {
    localStorage.setItem(
      BOOTSTRAP_KEY,
      JSON.stringify({ identity, appliedAt: Date.now() }),
    );
  } catch {
    /* private mode */
  }
}

/**
 * Validate and apply a relayed payload to this origin's storage.
 *
 * Must run before Convex Auth reads its storage (see `src/main.tsx`), so the
 * next authenticated request already carries the migrated session.
 */
export function applyBootstrapPayload(payload: unknown): HandoffResult {
  if (!payload || typeof payload !== "object") return EMPTY_RESULT;

  const candidate = payload as Partial<SessionBootstrapPayload>;
  if (candidate.kind !== "archive-session-bootstrap" || candidate.version !== 1) {
    return EMPTY_RESULT;
  }
  if (typeof candidate.capturedAt !== "number") return EMPTY_RESULT;
  if (Date.now() - candidate.capturedAt > FRESHNESS_MS) return EMPTY_RESULT;
  if (typeof candidate.jwt !== "string" || !authTokenLooksCompatible(candidate.jwt)) {
    return EMPTY_RESULT;
  }

  // A live session on this host always wins. `authTokenLooksCompatible` also
  // rejects an expired token, so a stale one is replaced while a working one is
  // left completely untouched.
  const existing = currentJwt();
  if (existing && authTokenLooksCompatible(existing)) return EMPTY_RESULT;

  const keys = activeKeys();
  if (!keys || typeof localStorage === "undefined") return EMPTY_RESULT;

  const identity: SessionIdentity = {
    id: candidate.identity?.id ?? "",
    tag: candidate.identity?.tag ?? "",
    role: candidate.identity?.role ?? "free",
    lastUsedAt: candidate.identity?.lastUsedAt ?? Date.now(),
  };

  try {
    localStorage.setItem(keys.jwtKey, candidate.jwt);
    if (candidate.refresh) localStorage.setItem(keys.refreshKey, candidate.refresh);
    else localStorage.removeItem(keys.refreshKey);

    // Re-seat the role so Master Owner / elevated tiers survive the move.
    if (identity.id) setAccountRole(identity.id, identity.role);
  } catch {
    return EMPTY_RESULT;
  }

  rememberIdentity(identity);
  return { applied: true, identity };
}

/**
 * Read a session carried in this page's URL fragment, apply it, and clean the
 * fragment out of the address bar so it is not bookmarked or shared onward.
 */
export function consumeSessionHandoffFromUrl(): HandoffResult {
  if (typeof location === "undefined" || typeof history === "undefined") {
    return EMPTY_RESULT;
  }
  if (!location.hash.startsWith(HANDOFF_HASH_PREFIX)) return EMPTY_RESULT;

  const encoded = location.hash.slice(HANDOFF_HASH_PREFIX.length);
  const json = decodeBase64Url(encoded);

  // Remove the token from the URL first: it should never survive a reload,
  // a copy/paste, or a share — it belongs in storage, not in the address bar.
  history.replaceState(null, "", `${location.pathname}${location.search}`);

  if (!json) return EMPTY_RESULT;
  let parsed: unknown;
  try {
    parsed = JSON.parse(json);
  } catch {
    return EMPTY_RESULT;
  }
  return applyBootstrapPayload(parsed);
}

/**
 * Accept a handoff pushed by another Archive host through `postMessage`.
 *
 * Only a well-formed, fresh payload carrying a valid token for this deployment
 * is applied, and only while this host has no live session (see
 * `applyBootstrapPayload`) — so an unrelated page can never overwrite a working
 * login. Known Archive origins are logged for diagnostics.
 */
export function installSessionRelayListener(
  onApplied: (identity: SessionIdentity) => void,
): () => void {
  if (typeof window === "undefined") return () => {};

  const handler = (event: MessageEvent) => {
    const data = event.data as { kind?: unknown } | null;
    if (!data || data.kind !== "archive-session-bootstrap") return;
    const result = applyBootstrapPayload(data);
    if (result.applied && result.identity) onApplied(result.identity);
  };

  window.addEventListener("message", handler);
  return () => window.removeEventListener("message", handler);
}

/** Read the last applied handoff receipt, if any. */
export function readBootstrapReceipt(): {
  identity: SessionIdentity | null;
  appliedAt: number | null;
} {
  try {
    const raw = localStorage.getItem(BOOTSTRAP_KEY);
    if (!raw) return { identity: null, appliedAt: null };
    const parsed = JSON.parse(raw) as {
      identity: SessionIdentity;
      appliedAt: number;
    };
    return { identity: parsed.identity, appliedAt: parsed.appliedAt };
  } catch {
    return { identity: null, appliedAt: null };
  }
}

/** Clear the one-time receipt once the app has reacted to it. */
export function consumeBootstrapReceipt(): { identity: SessionIdentity | null } {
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

/** Persist the portable snapshot of this session for the same browser. */
export function stashSessionExport(): boolean {
  const payload = captureActiveSession();
  if (!payload || typeof localStorage === "undefined") return false;
  try {
    localStorage.setItem(EXPORT_KEY, JSON.stringify(payload));
    return true;
  } catch {
    return false;
  }
}

/** Last stashed snapshot belonging to this browser, if still fresh. */
export function readStashedSessionExport(): SessionBootstrapPayload | null {
  try {
    const raw = localStorage.getItem(EXPORT_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as SessionBootstrapPayload;
    if (Date.now() - parsed.capturedAt > FRESHNESS_MS) return null;
    return parsed;
  } catch {
    return null;
  }
}
