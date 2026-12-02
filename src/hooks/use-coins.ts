import { useEffect, useSyncExternalStore } from "react";
import { toast } from "sonner";
import { useAuth } from "@/hooks/use-auth";
import { uiTierOf } from "@/components/archive/tier";
import { isDungeonMasterTag } from "@/lib/economy";
import {
  claimDailyLogin,
  getAccount,
  subscribeEconomy,
  type AccountCoins,
  type CoinTier,
} from "@/lib/economy";

/** Map the app's access tier onto the four coin-economy tiers. */
export function coinTierOf(user: {
  tag?: string | null;
  isSecondaryOwner?: boolean | null;
  role?: string | null;
  proUnlocked?: boolean | null;
} | null | undefined): CoinTier {
  if (!user) return "standard";
  const tier = uiTierOf(user);
  if (tier === "master") return "ultra-pro";
  if (tier === "co-owner") return "ultra";
  if (tier === "pro") return "pro";
  return "standard";
}

export interface CoinState {
  tag: string | null;
  account: AccountCoins;
  balance: number;
  tier: CoinTier;
}

/**
 * Live Archive Coins for the signed-in account, plus the automatic daily login
 * grant. The grant is idempotent per local day (see `claimDailyLogin`), so a
 * remount, a second tab or React StrictMode can never double-claim.
 */
export function useCoins(): CoinState {
  const { user } = useAuth();
  const tag = user?.tag ?? null;
  const account = useSyncExternalStore(
    subscribeEconomy,
    () => getAccount(tag),
    () => getAccount(tag),
  );

  useEffect(() => {
    if (!tag) return;
    const result = claimDailyLogin(tag);
    if (!result.claimed) return;
    toast.success(`+${result.amount} Archive Coins — daily login`, {
      description:
        result.streakGift > 0
          ? `${result.streakDays}-day streak · +${result.streakGift} bonus coins`
          : `Streak day ${result.streakDays} · ${result.nextGiftIn} to the next 30-day gift`,
    });
  }, [tag]);

  const dm = isDungeonMasterTag(tag);
  return {
    tag,
    account,
    balance: dm ? Number.POSITIVE_INFINITY : account.balance,
    tier: coinTierOf(user),
  };
}
