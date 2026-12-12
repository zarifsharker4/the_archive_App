/**
 * Entitlement rules — the single definition of "does this account have Pro?".
 *
 * The same function runs on the Convex backend (`convex/entitlements.ts`,
 * which is the authority) and in the browser (the Settings tier switcher,
 * Harrington AI and every studio gate) so the UI can never disagree with the
 * server about a tier.
 *
 * The Pro model is deliberately split into two ideas:
 *
 *   - **Entitled** — the account holds a live grant. A permanent One-Time Link
 *     sets `proUnlocked` with no expiry, while a One-Time / Daily PIN sets
 *     `proUnlocked` plus a `proExpiresAt` that ends when its validity window
 *     (or the current UTC day, whichever is sooner) runs out.
 *   - **Active** (`isPro`) — the grant is live *and* the account is currently
 *     in Premium mode. Switching to Standard keeps the grant but parks the Pro
 *     toolset until Premium mode is selected again.
 *
 * Rules, in order:
 *   1. A guest session may hold a *temporary* grant from a Daily / One-Time
 *      PIN (day-scoped) but never a permanent One-Time Link grant.
 *   2. The Dungeon Master is always entitled and always Pro.
 *   3. `proUnlocked` grants Pro unless premium was explicitly revoked or the
 *      grant's `proExpiresAt` has passed.
 *   4. Everything else is free.
 */

export type EntitlementTier = "free" | "pro" | "co-owner" | "master";

/** Explicit Standard / Premium preference stored on the account. */
export type ProMode = "standard" | "premium";

/** How a Pro grant was obtained. `none` means no live grant. */
export type ProSource = "none" | "link" | "pin" | "owner";

/** The subset of a users row the entitlement rules depend on. */
export interface EntitlementUser {
  tag?: string | null;
  isAnonymous?: boolean;
  proUnlocked?: boolean;
  /** End of a time-limited grant; absent means the grant never lapses. */
  proExpiresAt?: number;
  premiumRevokedAt?: number;
  /** Persisted Standard / Premium switch; absent means Premium. */
  proMode?: ProMode;
  /** What granted the live entitlement. */
  proSource?: string;
  isSecondaryOwner?: boolean;
  role?: string;
}

const GUEST_TAG_RE = /^@guest_\d+$/;

/** Is this @tag a server-allocated guest handle? */
export function isGuestTag(tag: string | null | undefined): boolean {
  return GUEST_TAG_RE.test((tag ?? "").trim().toLowerCase());
}

/** A guest session: an anonymous Convex Auth session, or a `@guest_N` handle. */
export function isGuestIdentity(
  user: EntitlementUser | null | undefined,
): boolean {
  if (!user) return false;
  return !!user.isAnonymous || isGuestTag(user.tag);
}

/** Case-insensitive Dungeon Master test, mirroring `convex/util.ts`. */
export function isOwnerHandle(tag: string | null | undefined): boolean {
  const clean = (tag ?? "").trim().replace(/^@+/, "").toLowerCase();
  return (
    clean === "zarif_sarker" ||
    clean === "master_owner" ||
    clean === "hawkins_master"
  );
}

export interface Entitlement {
  tier: EntitlementTier;
  /** True when a live grant exists, regardless of Standard/Premium mode. */
  isEntitled: boolean;
  /** True only when Pro tools may actually run (entitled + Premium mode). */
  isPro: boolean;
  isGuest: boolean;
  /** The live grant itself — owner, permanent link or active PIN window. */
  isPremium: boolean;
  /** True when the grant ends on its own (a Day / One-Time PIN). */
  isTemporary: boolean;
  /** Absolute end of a temporary grant, or null for lifetime access. */
  expiresAt: number | null;
  /** The account's Standard / Premium preference. */
  proMode: ProMode;
  /** How the entitlement was granted. */
  source: ProSource;
}

const NONE: Entitlement = {
  tier: "free",
  isEntitled: false,
  isPro: false,
  isGuest: false,
  isPremium: false,
  isTemporary: false,
  expiresAt: null,
  proMode: "standard",
  source: "none",
};

function normalizeSource(
  raw: string | undefined,
  expiresAt: number | null,
): ProSource {
  if (raw === "link" || raw === "pin" || raw === "owner") return raw;
  if (raw === "daily_pin") return "pin";
  return expiresAt === null ? "link" : "pin";
}

/**
 * Resolve an account's entitlement. `user === null` means "signed out", which
 * is always free.
 */
export function entitlementOf(
  user: EntitlementUser | null | undefined,
  now = Date.now(),
): Entitlement {
  if (!user) return { ...NONE };

  const isGuest = isGuestIdentity(user);
  const mode: ProMode = user.proMode === "standard" ? "standard" : "premium";
  const expiresAt =
    typeof user.proExpiresAt === "number" ? user.proExpiresAt : null;
  const notExpired = expiresAt === null || expiresAt > now;
  const baseGrant =
    !!user.proUnlocked && !user.premiumRevokedAt && notExpired;

  if (isGuest) {
    // Guests may hold a temporary PIN grant, never a permanent link grant.
    const entitled = baseGrant && expiresAt !== null;
    const active = entitled && mode === "premium";
    return {
      tier: entitled ? "pro" : "free",
      isEntitled: entitled,
      isPro: active,
      isGuest: true,
      isPremium: entitled,
      isTemporary: entitled,
      expiresAt: entitled ? expiresAt : null,
      proMode: active ? "premium" : "standard",
      source: entitled ? normalizeSource(user.proSource, expiresAt) : "none",
    };
  }

  // The Dungeon Master is always entitled, and always keeps the Pro toolset
  // available (their admin surfaces must never lock behind their own switch).
  if (isOwnerHandle(user.tag)) {
    return {
      tier: "master",
      isEntitled: true,
      isPro: true,
      isGuest: false,
      isPremium: true,
      isTemporary: false,
      expiresAt: null,
      proMode: mode,
      source: "owner",
    };
  }

  const entitled = baseGrant;
  const active = entitled && mode === "premium";

  return {
    tier: entitled ? "pro" : "free",
    isEntitled: entitled,
    isPro: active,
    isGuest: false,
    isPremium: entitled,
    isTemporary: entitled && expiresAt !== null,
    expiresAt: entitled ? expiresAt : null,
    proMode: mode,
    source: entitled ? normalizeSource(user.proSource, expiresAt) : "none",
  };
}
