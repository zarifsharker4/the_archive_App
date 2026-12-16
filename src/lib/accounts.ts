/**
 * Standard-mode account switcher.
 *
 * Convex Auth keeps the active session in localStorage under
 * `__convexAuthJWT_<namespace>` / `__convexAuthRefreshToken_<namespace>`.
 * We snapshot those two values per account plus the account's role so
 * switching is instant and offline-safe — no re-authentication round trip.
 *
 * Cross-domain migration note
 * --------------------------
 * Convex Auth sessions are origin-scoped. The current deployment and a new
 * deployment host (`https://thearchiveapp.vercel.app`) each keep their own
 * JWT in their own localStorage, but both point at the same Convex backend.
 * That means the server-side identity and role already exist for both hosts;
 * the only missing piece is the local token on the new host.
 *
 * This module therefore exposes helpers to:
 *   1. Export the currently active session + role snapshot in a portable shape
 *      that a relay (see `src/lib/cross-domain-session.ts`) can send to another
 *      origin over postMessage.
 *   2. Import that portable shape back into localStorage on the receiving host
 *      so Convex Auth recognizes the existing server session immediately.
 *
 * This preserves Dungeon Master rights because the role travels with the export
 * and is re-applied to the local registry on the receiving host.
 */

import { CONVEX_URL } from "@/lib/convex-url";

/** localStorage key holding the permanent account registry (never guests). */
export const ACCOUNTS_REGISTRY_KEY = "archive.accounts";
const REGISTRY_KEY = ACCOUNTS_REGISTRY_KEY;
const JWT_PREFIX = "__convexAuthJWT_";
const REFRESH_PREFIX = "__convexAuthRefreshToken_";
/** Shared prefix of every key `@convex-dev/auth` writes (JWT, refresh, verifier). */
const CONVEX_AUTH_KEY_PREFIX = "__convexAuth";

/**
 * sessionStorage key recording a switch that is about to reload the page.
 *
 * A switch writes a saved token into the live auth slots and then reloads so
 * Convex Auth re-reads storage. If that saved session turns out to be expired
 * anyway, the reload lands signed out — and the router must say "that slot's
 * session expired, sign in again" instead of quietly minting a guest session.
 * The marker is how the router knows a *switch* happened rather than a normal
 * signed-out visit.
 */
export const ACCOUNT_SWITCH_MARKER_KEY = "archive.account.switch";

export interface AccountSwitchMarker {
  accountId: string;
  tag: string;
  at: number;
}

/**
 * Guest handles are server-allocated (`@guest_1`, `@guest_2`, …) and strictly
 * temporary, so they are never allowed to become a permanent tray slot.
 *
 * Enforced at the storage boundary (`readRegistry` / `writeRegistry`) rather
 * than only in the UI: every writer — the auth screen, the account drawer, a
 * cross-domain hand-off — goes through this module, so no future caller can
 * append a guest session to the permanent account list.
 */
export function isGuestAccountTag(tag: string | null | undefined): boolean {
  const clean = (tag ?? "").trim();
  return /^@?guest_\d+$/i.test(clean) || /^@?temp_master_/i.test(clean);
}

export interface SwitchAccount {
  id: string;
  tag: string;
  /** Main / Alt / Personal / Testing — the user's own name for this slot. */
  label: string;
  /** Either a preset retro icon id, or an arbitrary image URL. */
  avatar: string;
  addedAt: number;
  lastUsedAt: number;
  /** The owner role granted at sign-up: master | co-owner | pro | free. */
  role: string;
  /** Snapshotted Convex Auth JWT so a second browser continues the session. */
  jwt?: string;
  /** Snapshotted Convex Auth refresh token so a second browser can re-issue. */
  refresh?: string;
}

/** Preset 1980s-retro avatars offered in the Add Account picker. */
export const PRESET_AVATARS: { id: string; label: string; glyph: string }[] = [
  { id: "badge", label: "Archive Badge", glyph: "★" },
  { id: "flame", label: "Flame", glyph: "▲" },
  { id: "crown", label: "Crown", glyph: "♛" },
  { id: "bolt", label: "Bolt", glyph: "⚡" },
  { id: "skull", label: "Skull", glyph: "☠" },
  { id: "ghost", label: "Ghost", glyph: "◈" },
  { id: "tape", label: "Cassette", glyph: "◉" },
  { id: "pixel", label: "Pixel", glyph: "▚" },
];

export const ACCOUNT_LABELS = ["Main", "Alt", "Personal", "Testing"] as const;
export type AccountLabel = (typeof ACCOUNT_LABELS)[number];

interface StoredAccount extends SwitchAccount {
  jwt?: string;
  refresh?: string;
}

export function readRegistry(): StoredAccount[] {
  try {
    const raw = localStorage.getItem(REGISTRY_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    // Guests never surface here, even if an older build wrote one.
    return (parsed as StoredAccount[]).filter(
      (row) => !!row && !isGuestAccountTag(row.tag),
    );
  } catch {
    return [];
  }
}

/**
 * Broadcast emitted whenever the registry changes.
 *
 * `AccountProvider` listens for this so a write made anywhere — the auth
 * screen, the settings panel, a cross-domain hand-off — repaints the account
 * tray immediately. Before this, callers that used these helpers directly
 * saved the account to localStorage but left the mounted provider's state
 * stale, so a newly added account was missing from the switcher until a full
 * reload.
 */
export const ACCOUNTS_CHANGED_EVENT = "archive:accounts-changed";

function notifyAccountsChanged(): void {
  try {
    window.dispatchEvent(new Event(ACCOUNTS_CHANGED_EVENT));
  } catch {
    /* no window (SSR / tests) — consumers read storage on mount anyway */
  }
}

function writeRegistry(rows: StoredAccount[]): void {
  // Single choke point for the "guests never persist" rule.
  const permanent = rows.filter(
    (row) => !!row && !isGuestAccountTag(row.tag),
  );
  try {
    localStorage.setItem(REGISTRY_KEY, JSON.stringify(permanent));
  } catch {
    /* private mode */
  }
  notifyAccountsChanged();
}

/**
 * Strip every guest row from the permanent registry.
 *
 * Returns how many permanent accounts remain, which the guest teardown uses to
 * decide whether the local IndexedDB vault still belongs to somebody.
 */
export function purgeGuestRegistryRows(): number {
  const rows = readRegistry();
  const permanent = rows.filter((row) => !isGuestAccountTag(row.tag));
  if (permanent.length !== rows.length) writeRegistry(permanent);
  return permanent.length;
}

/** Show that a switch is in flight (read after the reload by the router). */
export function markAccountSwitch(marker: Omit<AccountSwitchMarker, "at">): void {
  try {
    sessionStorage.setItem(
      ACCOUNT_SWITCH_MARKER_KEY,
      JSON.stringify({ ...marker, at: Date.now() }),
    );
  } catch {
    /* private mode — the router simply shows its normal signed-out gate */
  }
}

/** The switch that is settling, or null when this is an ordinary load. */
export function readAccountSwitchMarker(): AccountSwitchMarker | null {
  try {
    const raw = sessionStorage.getItem(ACCOUNT_SWITCH_MARKER_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<AccountSwitchMarker>;
    if (typeof parsed.accountId !== "string" || typeof parsed.at !== "number") {
      return null;
    }
    return {
      accountId: parsed.accountId,
      tag: typeof parsed.tag === "string" ? parsed.tag : "",
      at: parsed.at,
    };
  } catch {
    return null;
  }
}

export function clearAccountSwitchMarker(): void {
  try {
    sessionStorage.removeItem(ACCOUNT_SWITCH_MARKER_KEY);
  } catch {
    /* nothing to clear */
  }
}

/**
 * sessionStorage key recording that this document reloaded because the live
 * Convex Auth session was just *replaced* by a different account.
 *
 * Why this marker has to exist
 * ----------------------------
 * Convex Auth holds one token pair per origin. `signIn(...)` writes the new
 * tokens into that pair, but the already-mounted Convex client only registers a
 * fresh token fetcher when the "is authenticated" flag *changes* — and adding a
 * second account keeps it `true`. Every query therefore kept resolving as the
 * account that was active before "Add Account" (`users.currentUser` included),
 * so the new profile could never be registered and the previous account stayed
 * active. Reloading makes the client boot on the token that is now in storage
 * (the same mechanism profile switching already relies on); this marker tells
 * the auth screen that the reload belongs to an Add Account flow and must be
 * finished — register the profile, claim a tag if the account is brand new, and
 * route into the dashboard.
 */
export const ACCOUNT_SESSION_REPLACED_KEY = "archive.account.replaced";

/** Record that the next document load must settle an Add Account session swap. */
export function markSessionReplaced(): void {
  try {
    sessionStorage.setItem(ACCOUNT_SESSION_REPLACED_KEY, String(Date.now()));
  } catch {
    /* private mode — the swap still lands, only the resume hint is lost */
  }
}

/** Is this load the one that follows an Add Account session swap? */
export function hasSessionReplacement(): boolean {
  try {
    return sessionStorage.getItem(ACCOUNT_SESSION_REPLACED_KEY) !== null;
  } catch {
    return false;
  }
}

/** The swap was settled (or abandoned) — stop resuming it. */
export function clearSessionReplacement(): void {
  try {
    sessionStorage.removeItem(ACCOUNT_SESSION_REPLACED_KEY);
  } catch {
    /* nothing to clear */
  }
}

/**
 * Is a saved JWT already past its `exp` claim?
 *
 * Convex Auth JWTs are short-lived, so a slot saved weeks ago carries an
 * expired token even though its refresh token is still good. Writing that dead
 * token into storage and reloading would land the visitor signed out — which is
 * exactly the state that used to be papered over with a brand-new guest
 * session. Decoding `exp` here lets the switcher distinguish "revive locally"
 * from "this slot needs a fresh sign-in".
 */
function snapshotExpired(jwt: string): boolean {
  try {
    const payload = jwt.split(".")[1];
    if (!payload) return true;
    const json = atob(payload.replace(/-/g, "+").replace(/_/g, "/"));
    const claims = JSON.parse(json) as { exp?: number };
    if (typeof claims.exp !== "number") return false;
    return claims.exp * 1000 <= Date.now();
  } catch {
    return true;
  }
}

/**
 * The exact localStorage keys Convex Auth uses on this deployment.
 *
 * @convex-dev/auth namespaces its storage with the Convex client address
 * (`${key}_${address.replace(/[^a-zA-Z0-9]/g, "")}`), so the key names are
 * deterministic for a given `VITE_CONVEX_URL`. That matters for session
 * migration: a host that has never signed anyone in has no token key yet, and
 * we still need to write one that Convex Auth will read on the next load.
 */
export function authStorageKeys(): { jwtKey: string; refreshKey: string } {
  const suffix = CONVEX_URL.replace(/[^a-zA-Z0-9]/g, "");
  return { jwtKey: `${JWT_PREFIX}${suffix}`, refreshKey: `${REFRESH_PREFIX}${suffix}` };
}

/**
 * Locate the currently active Convex Auth token keys.
 *
 * Prefers whatever key actually exists in storage (so a build pointed at a
 * different deployment keeps following the live session), and falls back to
 * the deterministic key for this deployment so a migrated session can be
 * seeded before the first sign-in.
 */
export function activeKeys(): { jwtKey: string; refreshKey: string } | null {
  if (typeof localStorage === "undefined") return null;
  let existing: string | undefined;
  try {
    existing = Object.keys(localStorage).find((k) => k.startsWith(JWT_PREFIX));
  } catch {
    return null;
  }
  if (existing) {
    const suffix = existing.slice(JWT_PREFIX.length);
    return { jwtKey: existing, refreshKey: `${REFRESH_PREFIX}${suffix}` };
  }
  return authStorageKeys();
}

/** The live Convex Auth JWT on this origin, or null when signed out. */
export function currentJwt(): string | null {
  const keys = activeKeys();
  if (!keys) return null;
  try {
    const token = localStorage.getItem(keys.jwtKey);
    return token && token.length > 0 ? token : null;
  } catch {
    return null;
  }
}

export function listAccounts(): SwitchAccount[] {
  // Strip the snapshotted tokens: this list is rendered in the settings UI,
  // and credentials never belong on screen. Fields are picked explicitly so
  // the omission stays lint-clean without rest-sibling destructuring.
  return readRegistry()
    .map((acct) => ({
      id: acct.id,
      tag: acct.tag,
      label: acct.label,
      avatar: acct.avatar,
      addedAt: acct.addedAt,
      lastUsedAt: acct.lastUsedAt,
      role: acct.role,
    }))
    .sort((a, b) => b.lastUsedAt - a.lastUsedAt);
}

/** Snapshot the live session into the account with this id. */
export function rememberSession(id: string, tag?: string): void {
  const keys = activeKeys();
  if (!keys) return;
  const known = readRegistry().find((r) => r.id === id);
  if (isGuestAccountTag(tag) || (known && isGuestAccountTag(known.tag))) return;
  const jwt = localStorage.getItem(keys.jwtKey) ?? undefined;
  const refresh = localStorage.getItem(keys.refreshKey) ?? undefined;
  const rows = readRegistry();
  const idx = rows.findIndex((r) => r.id === id);
  if (idx >= 0) {
    rows[idx] = { ...rows[idx], jwt, refresh, lastUsedAt: Date.now() };
  } else {
    // Never invent a nameless permanent slot: a session can only be remembered
    // for an identified, non-guest account.
    if (!tag) return;
    rows.push({
      id,
      tag,
      label: "Main",
      avatar: "",
      addedAt: Date.now(),
      lastUsedAt: Date.now(),
      role: "free",
      jwt,
      refresh,
    });
  }
  writeRegistry(rows);
}

/** Register the signed-in account as switchable (idempotent). */
export function addAccount(id: string, tag: string, role: string = "free"): void {
  // A guest session is a throwaway identity: it must never take a permanent
  // slot in the switcher, no matter which screen calls this.
  if (isGuestAccountTag(tag)) return;
  // Read before the session snapshot so a brand-new canonical row can be told
  // apart from one that already had user-chosen display metadata.
  const before = readRegistry();
  const canonicalBefore = before.find((r) => r.id === id);
  rememberSession(id, tag);
  const rows = readRegistry();

  // A slot named before signing in (the Add Account picker) carries a synthetic
  // id and no session. Once the real Convex user arrives, fold that placeholder
  // into the canonical row — keeping the chosen label/avatar — instead of
  // leaving two entries for the same @tag in the tray.
  const placeholder = rows.find(
    (r) =>
      r.id !== id &&
      !r.jwt &&
      !!tag &&
      r.tag.replace(/^@/, "").toLowerCase() === tag.replace(/^@/, "").toLowerCase(),
  );

  writeRegistry(
    rows
      .filter((r) => r.id !== placeholder?.id)
      .map((r) =>
        r.id === id
          ? {
              ...r,
              tag,
              label: canonicalBefore?.label || placeholder?.label || r.label || "Main",
              avatar: canonicalBefore?.avatar || placeholder?.avatar || r.avatar || "",
              role,
              lastUsedAt: Date.now(),
            }
          : r,
      ),
  );
}

/** Save a slot's display metadata (tag name, avatar, label). */
export function updateAccountMeta(
  id: string,
  meta: { tag?: string; label?: string; avatar?: string },
): void {
  if (isGuestAccountTag(meta.tag)) return;
  const rows = readRegistry();
  writeRegistry(rows.map((r) => (r.id === id ? { ...r, ...meta } : r)));
}

/** Persist the display role of a slot (from the sign-up / login response). */
export function setAccountRole(id: string, role: string): void {
  const rows = readRegistry();
  writeRegistry(rows.map((r) => (r.id === id ? { ...r, role } : r)));
}

export function getAccountRole(id: string): string {
  const row = readRegistry().find((r) => r.id === id);
  return row?.role ?? "free";
}

/** Create a switcher slot for an account the user names up front. */
export function createAccountSlot(input: {
  id: string;
  tag: string;
  label: string;
  avatar: string;
  role?: string;
}): void {
  if (isGuestAccountTag(input.tag)) return;
  const rows = readRegistry();
  if (rows.some((r) => r.id === input.id)) {
    updateAccountMeta(input.id, input);
    return;
  }
  rows.push({
    id: input.id,
    tag: input.tag,
    label: input.label,
    avatar: input.avatar,
    addedAt: Date.now(),
    lastUsedAt: Date.now(),
    role: input.role ?? "free",
  });
  writeRegistry(rows);
}

/**
 * Switch to a saved account.
 *
 * A slot with a snapshotted session is swapped in and the page reloads so Convex
 * Auth re-reads storage — instant, offline, no round trip.
 *
 * A slot with **no** snapshot is a placeholder created by "Add Account" (a name,
 * an avatar and a label that has never been signed in on this device). That case
 * used to fall through to `removeItem`, i.e. pressing the slot silently signed the
 * user out of the account they were already using. It is now reported to the
 * caller so the UI can send them to the sign-in screen instead.
 *
 * Returns:
 *   - `switched`     — tokens written, the page is reloading into that account;
 *   - `current`      — the requested slot is already the live session;
 *   - `needs-signin` — placeholder slot, or no local auth storage;
 *   - `expired`      — saved JWT is past `exp` and there is no refresh token;
 *   - `missing`      — the slot is gone (another tab removed it).
 */
export type SwitchResult =
  | "switched"
  | "current"
  | "needs-signin"
  | "expired"
  | "missing";

export function switchAccount(
  id: string,
  currentId?: string | null,
): SwitchResult {
  const keys = activeKeys();
  let registry = readRegistry();
  const row = registry.find((r) => r.id === id);
  if (!row) return "missing";
  if (currentId && currentId === id) return "current";
  if (!row.jwt) return "needs-signin";
  if (!keys) return "needs-signin";
  // An expired access token is normal — Convex Auth re-issues it with the
  // refresh token. Without a refresh token there is nothing to revive, so the
  // slot is reported as expired instead of reloading into a dead session.
  if (snapshotExpired(row.jwt) && !row.refresh) return "expired";

  // Snapshot the session we are about to replace before touching the token
  // keys. Convex Auth refreshes the JWT over the life of a session, so the
  // stored snapshot can be older than the live one; without this the account
  // being left behind could come back expired (or, if it was never registered,
  // become unreachable entirely).
  const liveJwt = localStorage.getItem(keys.jwtKey) ?? undefined;
  const liveRefresh = localStorage.getItem(keys.refreshKey) ?? undefined;
  if (liveJwt) {
    registry = registry.map((r) => {
      const isLeaving = currentId ? r.id === currentId : r.jwt === liveJwt;
      return isLeaving && r.id !== id
        ? { ...r, jwt: liveJwt, refresh: liveRefresh, lastUsedAt: Date.now() }
        : r;
    });
  }

  // One write for both changes: remember the account being left *and* bump the
  // target's recency, so neither update can overwrite the other.
  const now = Date.now();
  writeRegistry(registry.map((r) => (r.id === id ? { ...r, lastUsedAt: now } : r)));

  // Any guest entrance markers belong to the session being left behind.
  try {
    sessionStorage.removeItem("archive.guest.doc");
    sessionStorage.removeItem("archive.guest.entrance");
  } catch {
    /* private mode */
  }

  // Record the switch before writing tokens: if the saved session turns out to
  // be unusable, the signed-out gate can name the slot and offer a fresh
  // sign-in rather than silently starting a guest session.
  markAccountSwitch({ accountId: id, tag: row.tag });

  localStorage.setItem(keys.jwtKey, row.jwt);
  if (row.refresh) localStorage.setItem(keys.refreshKey, row.refresh);
  else localStorage.removeItem(keys.refreshKey);
  if (typeof window !== "undefined") window.location.reload();
  return "switched";
}

/** Forget an account and drop its snapshot (signs out if it's active). */
export function forgetAccount(id: string): void {
  const keys = activeKeys();
  const row = readRegistry().find((r) => r.id === id);
  writeRegistry(readRegistry().filter((r) => r.id !== id));
  if (!keys || !row) return;
  if (localStorage.getItem(keys.jwtKey) === row.jwt) {
    localStorage.removeItem(keys.jwtKey);
    localStorage.removeItem(keys.refreshKey);
  }
}

/**
 * Sign out of **every** saved account on this device.
 *
 * Used by the full-screen Accounts view's "Log Out from All Accounts": it drops
 * the live Convex Auth token pair, any other deployment's token pair, every
 * snapshotted session inside the registry, and the registry itself — so no slot
 * can silently resume on the next load. Local vaults, chats and drops stay.
 *
 * Returns how many account slots were removed.
 */
export function signOutEveryAccount(): number {
  const count = readRegistry().length;
  if (typeof localStorage !== "undefined") {
    try {
      const stale: string[] = [];
      for (let i = 0; i < localStorage.length; i += 1) {
        const key = localStorage.key(i);
        if (key && key.startsWith(CONVEX_AUTH_KEY_PREFIX)) stale.push(key);
      }
      for (const key of stale) localStorage.removeItem(key);
    } catch {
      /* private mode */
    }
  }
  try {
    sessionStorage.removeItem("archive.guest.doc");
    sessionStorage.removeItem("archive.guest.entrance");
  } catch {
    /* private mode */
  }
  writeRegistry([]);
  return count;
}

/** Purge every local snapshot, token key and registry row for one account. */
export function purgeLocalAccount(id: string): void {
  const keys = activeKeys();
  // Read the row *before* filtering it out of the registry: the old order
  // removed the row first and then looked it up, so `row` was always undefined
  // and the guard below bailed out early — leaving the account's live JWT and
  // refresh token behind in localStorage after it had been "purged".
  const registry = readRegistry();
  const row = registry.find((r) => r.id === id);
  writeRegistry(registry.filter((r) => r.id !== id));
  if (!keys || !row) return;
  if (localStorage.getItem(keys.jwtKey) === row.jwt) {
    localStorage.removeItem(keys.jwtKey);
    localStorage.removeItem(keys.refreshKey);
  }
}

// ── Cross-domain session portability helpers ─────────────────────────────

/** Portable snapshot that can travel across deployment origins. */
export interface PortableSessionSnapshot {
  /** Convex Auth JWT from the current origin. */
  jwt: string;
  /** Matching refresh token, if present. */
  refresh?: string;
  /** Local role snapshot so the receiving host restores admin rights. */
  role: string;
  /** Last-used timestamp for the receiving host's registry. */
  lastUsedAt: number;
}

/**
 * Export the currently active account's session into a portable snapshot.
 *
 * This is what the cross-domain relay uses when a signed-in user reaches the
 * new deployment host. The server-side identity lives in Convex, so the only
 * thing that needs to move is the local token + role summary.
 */
export function exportActiveSessionSnapshot(): PortableSessionSnapshot | null {
  const keys = activeKeys();
  if (!keys) return null;

  const jwt = localStorage.getItem(keys.jwtKey);
  if (!jwt) return null;

  const refresh = localStorage.getItem(keys.refreshKey) ?? undefined;
  const registry = readRegistry();
  const active = registry[0] ?? null;

  return {
    jwt,
    refresh,
    role: active?.role ?? "free",
    lastUsedAt: active?.lastUsedAt ?? Date.now(),
  };
}

/**
 * Import a portable snapshot into the receiving host's localStorage.
 *
 * This is called on the target deployment after a relayed session arrives, so
 * Convex Auth can recognize the existing server session without another login.
 *
 * The role is also restored into the local account registry so Dungeon Master
 * and other elevated rights survive the domain transfer.
 */
export function importSessionSnapshot(
  snapshot: PortableSessionSnapshot,
  targetId?: string,
): boolean {
  const keys = activeKeys();
  if (!keys) return false;

  try {
    // Never blank an existing token: a minted-but-tokenless snapshot must only
    // carry role metadata, otherwise importing it would sign the user out.
    if (snapshot.jwt) {
      localStorage.setItem(keys.jwtKey, snapshot.jwt);
      if (snapshot.refresh) {
        localStorage.setItem(keys.refreshKey, snapshot.refresh);
      } else {
        localStorage.removeItem(keys.refreshKey);
      }
    }

    // Re-seat the role in the local registry so the receiving host inherits
    // the same account tier as the source host.
    const registry = readRegistry();
    const writeTarget = targetId ?? registry[0]?.id;
    if (writeTarget) {
      const updated = registry.map((r) =>
        r.id === writeTarget
          ? { ...r, role: snapshot.role, lastUsedAt: snapshot.lastUsedAt }
          : r,
      );
      writeRegistry(updated);
    }

    return true;
  } catch {
    return false;
  }
}
