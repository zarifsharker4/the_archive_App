import { getAuthUserId } from "@convex-dev/auth/server";
import { query } from "./_generated/server";
import { entitlementOf } from "../lib/entitlements";
import { isQuarantined, requireUser, type AuthedCtx } from "./util";

/**
 * Server-side Pro entitlement.
 *
 * Pro tools (Cerebro Studio / 3D Studio, VFX Studio, the Voice Notebook) must
 * never be opened by flipping a client-side flag. Two things enforce that:
 *
 *   - `proStatus` is the only tier the UI is allowed to trust. It is computed
 *     from the users row on every read, so a guest session, a revoked account
 *     or a row without `proUnlocked` all resolve to `isPro: false`.
 *   - `requirePro` is the gate every Pro-only backend function calls. A client
 *     that renders the studio anyway still cannot read or write Pro data.
 */

export type ProLockReason =
  | "signed_out"
  | "guest"
  | "revoked"
  | "locked"
  | "pro"
  | "owner";

export interface ProStatus {
  signedIn: boolean;
  isPro: boolean;
  isPremium: boolean;
  isGuest: boolean;
  tier: "free" | "pro" | "co-owner" | "master";
  reason: ProLockReason;
}

const SIGNED_OUT: ProStatus = {
  signedIn: false,
  isPro: false,
  isPremium: false,
  isGuest: false,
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
    const reason: ProLockReason = entitlement.isPro
      ? entitlement.tier === "master"
        ? "owner"
        : "pro"
      : entitlement.isGuest
        ? "guest"
        : user.premiumRevokedAt
          ? "revoked"
          : "locked";

    return {
      signedIn: true,
      isPro: entitlement.isPro,
      isPremium: entitlement.isPremium,
      isGuest: entitlement.isGuest,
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
    throw new Error(
      entitlement.isGuest
        ? "Pro tools require a registered account with an active Premium entitlement. Guest sessions cannot unlock them."
        : "Pro access required. Unlock Premium with a referral link or today's daily PIN first.",
    );
  }
  return { userId, user, entitlement };
}
