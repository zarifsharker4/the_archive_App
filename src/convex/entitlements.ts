import { getAuthUserId } from "@convex-dev/auth/server";
import { query } from "./_generated/server";
import {
  entitlementOf,
  type EntitlementTier,
  type ProMode,
  type ProSource,
} from "../lib/entitlements";
import { isQuarantined, requireUser, type AuthedCtx } from "./util";

/**
 * Server-side Pro entitlement — the authority for the whole Pro tier.
 *
 * Pro tools (Cerebro Studio, Voice Notebook, Harrington AI) must never be
 * opened by flipping a client-side flag. Two things enforce that:
 *
 *   - `proStatus` is the only tier shape the UI is allowed to trust. It is
 *     computed from the users row on every read, so a guest without a PIN, a
 *     revoked account, a lapsed day-scoped grant or an account parked in
 *     Standard mode all resolve to `isPro: false`.
 *   - `requirePro` is the gate every Pro-only backend function calls. A client
 *     that renders the studio anyway still cannot read or write Pro data.
 */

export type ProLockReason =
  | "signed_out"
  | "guest"
  | "revoked"
  | "expired"
  | "standard"
  | "locked"
  | "pro"
  | "owner";

export interface ProStatus {
  signedIn: boolean;
  /** The live grant exists (permanent link, active PIN window or owner). */
  isEntitled: boolean;
  /** Pro tools may run: entitled and currently in Premium mode. */
  isPro: boolean;
  /** Alias kept for older components: the live grant itself. */
  isPremium: boolean;
  isGuest: boolean;
  isTemporary: boolean;
  expiresAt: number | null;
  proMode: ProMode;
  source: ProSource;
  tier: EntitlementTier;
  reason: ProLockReason;
}

const SIGNED_OUT: ProStatus = {
  signedIn: false,
  isEntitled: false,
  isPro: false,
  isPremium: false,
  isGuest: false,
  isTemporary: false,
  expiresAt: null,
  proMode: "standard",
  source: "none",
  tier: "free",
  reason: "signed_out",
};

/**
 * The live entitlement for the caller. Safe to call while signed out — it
 * answers `signedIn: false` instead of throwing, so a locked studio can render
 * its upgrade screen without an error boundary.
 */
export const proStatus = query({
  args: {},
  handler: async (ctx): Promise<ProStatus> => {
    const userId = await getAuthUserId(ctx);
    if (!userId) return SIGNED_OUT;

    const user = await ctx.db.get(userId);
    if (!user || isQuarantined(user)) return SIGNED_OUT;

    const entitlement = entitlementOf(user);
    const now = Date.now();
    const expired =
      !!user.proUnlocked &&
      !user.premiumRevokedAt &&
      typeof user.proExpiresAt === "number" &&
      user.proExpiresAt <= now;

    const reason: ProLockReason = entitlement.isPro
      ? entitlement.tier === "master"
        ? "owner"
        : "pro"
      : entitlement.isEntitled && entitlement.proMode === "standard"
        ? "standard"
        : expired
          ? "expired"
          : entitlement.isGuest
            ? "guest"
            : user.premiumRevokedAt
              ? "revoked"
              : "locked";

    return {
      signedIn: true,
      isEntitled: entitlement.isEntitled,
      isPro: entitlement.isPro,
      isPremium: entitlement.isPremium,
      isGuest: entitlement.isGuest,
      isTemporary: entitlement.isTemporary,
      expiresAt: entitlement.expiresAt,
      proMode: entitlement.proMode,
      source: entitlement.source,
      tier: entitlement.tier,
      reason,
    };
  },
});

/**
 * Backend gate for Pro-only functions. Mirrors `proStatus` exactly because
 * both go through `entitlementOf`.
 */
export async function requirePro(ctx: AuthedCtx) {
  const { userId, user } = await requireUser(ctx);
  const entitlement = entitlementOf(user);
  if (!entitlement.isPro) {
    if (entitlement.isEntitled && entitlement.proMode === "standard") {
      throw new Error(
        "Pro is entitled on this account but Standard mode is selected. Switch to Premium in Settings to use Pro tools.",
      );
    }
    if (
      user.proUnlocked &&
      !user.premiumRevokedAt &&
      typeof user.proExpiresAt === "number" &&
      user.proExpiresAt <= Date.now()
    ) {
      throw new Error(
        "Today's temporary Pro access has ended. Redeem a fresh One-Time / Daily PIN or a permanent One-Time Link to use Pro tools again.",
      );
    }
    throw new Error(
      entitlement.isGuest
        ? "Pro tools require an active Premium entitlement. Guests can redeem today's One-Time / Daily PIN for temporary access, or create a full account for a permanent One-Time Link."
        : "Pro access required. Redeem a permanent One-Time Link or today's One-Time / Daily PIN first.",
    );
  }
  return { userId, user, entitlement };
}
