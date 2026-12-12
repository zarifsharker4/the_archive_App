import { isOwnerTag } from "@/lib/owner";

// ── Account tier + badge ──────────────────────────────────────────────────
// Kept out of `bits.tsx` so the component module exports only components
// (React Fast Refresh requires that) while these shared values stay importable.

export type UiTier = "free" | "pro" | "co-owner" | "master";

export const TIER_LABEL: Record<UiTier, string> = {
  free: "Free",
  pro: "Pro",
  "co-owner": "Co-Owner",
  master: "Dungeon Master",
};

/**
 * Resolve an account's tier client-side.
 *
 * Mirrors `tierOf` in `src/convex/referrals.ts`. This is presentation only —
 * every privilege is enforced server-side, so a client can be wrong here
 * without gaining anything; it just renders the wrong badge.
 */
export function uiTierOf(user: {
  tag?: string | null;
  isSecondaryOwner?: boolean | null;
  role?: string | null;
  proUnlocked?: boolean | null;
  proExpiresAt?: number | null;
  premiumRevokedAt?: number | null;
}): UiTier {
  // Master is keyed on the tag, exactly as the server does — and compared
  // case-insensitively through the shared helper, so a row stored as
  // `@zarif_sarker` still renders the Dungeon Master badge.
  if (isOwnerTag(user.tag)) return "master";
  if (user.isSecondaryOwner || user.role === "secondary_owner") return "co-owner";
  // A revoked grant and a lapsed day-scoped PIN both read as free: the badge
  // must never advertise Premium after the entitlement has ended.
  if (user.premiumRevokedAt) return "free";
  if (
    user.proUnlocked &&
    (user.proExpiresAt === undefined ||
      user.proExpiresAt === null ||
      user.proExpiresAt > Date.now())
  ) {
    return "pro";
  }
  return "free";
}
