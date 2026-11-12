/**
 * Entitlement rules — the single definition of "does this account have Pro?".
 *
 * The same function runs on the Convex backend (`convex/entitlements.ts`,
 * which is the authority) and in the browser (`UpgradeModal`, the Studio
 * gates) so the UI can never disagree with the server about a tier.
 *
 * Rules, in order:
 *   1. A guest session is NEVER Pro. Guests are throwaway demo identities and
 *      nothing they type — including a 4-digit PIN — may unlock paid tools.
 *   2. The Dungeon Master is always Pro.
 *   3. `proUnlocked` grants Pro unless premium was explicitly revoked or the
 *      grant's `proExpiresAt` has passed (a timed Pro PIN).
 *   4. Everything else is free.
 */

export type EntitlementTier = "free" | "pro" | "co-owner" | "master";

/** The subset of a users row the entitlement rules depend on. */
export interface EntitlementUser {
  tag?: string | null;
  isAnonymous?: boolean;
  proUnlocked?: boolean;
  /** End of a time-limited grant; absent means the grant never lapses. */
  proExpiresAt?: number;
  premiumRevokedAt?: number;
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
  return clean === "zarif_sarker" || clean === "master_owner";
}

export interface Entitlement {
  tier: EntitlementTier;
  /** True only when Pro tools may actually run. */
  isPro: boolean;
  isGuest: boolean;
  /** Pro unlocked and not revoked (owner and guests included in the rules). */
  isPremium: boolean;
}

/**
 * Resolve an account's entitlement. `user === null` means "signed out", which
 * is always free.
 */
export function entitlementOf(
  user: EntitlementUser | null | undefined,
): Entitlement {
  if (!user) {
    return { tier: "free", isPro: false, isGuest: false, isPremium: false };
  }

  const isGuest = isGuestIdentity(user);
  if (isGuest) {
    // A guest can never hold a paid tier, even if a stale row says otherwise.
    return { tier: "free", isPro: false, isGuest: true, isPremium: false };
  }

  if (isOwnerHandle(user.tag)) {
    return { tier: "master", isPro: true, isGuest: false, isPremium: true };
  }

  const premium =
    !!user.proUnlocked &&
    !user.premiumRevokedAt &&
    (user.proExpiresAt === undefined || user.proExpiresAt > Date.now());
  if (user.isSecondaryOwner || user.role === "secondary_owner") {
    return {
      tier: "co-owner",
      isPro: premium,
      isGuest: false,
      isPremium: premium,
    };
  }

  return {
    tier: premium ? "pro" : "free",
    isPro: premium,
    isGuest: false,
    isPremium: premium,
  };
}
