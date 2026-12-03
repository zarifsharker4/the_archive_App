import { useEffect, useRef } from "react";
import { useMutation, useQuery } from "convex/react";
import { toast } from "sonner";
import { api } from "@/convex/_generated/api";

/**
 * The client's view of the Archive Coins economy.
 *
 * `api.economy.wallet` is authoritative; this hook adds the one piece of
 * automation the spec asks for — the daily login reward is claimed as soon as
 * the app sees an unclaimed day, once per mount, with no duplicate claims (the
 * mutation itself is idempotent per UTC day).
 */
export function useEconomy({ announce = true }: { announce?: boolean } = {}) {
  const wallet = useQuery(api.economy.wallet);
  const claim = useMutation(api.economy.claimDaily);
  const attempted = useRef(false);

  useEffect(() => {
    if (!wallet?.signedIn || !wallet.canClaimToday || attempted.current) return;
    attempted.current = true;
    void claim()
      .then((result) => {
        if (result.alreadyClaimed || !announce) return;
        toast.success(`+${result.granted} Archive Coins`, {
          description:
            result.bonus > 0
              ? `${result.streak}-day streak · includes the ${result.bonus}-coin monthly gift`
              : `Daily login · day ${result.streak} of your streak`,
        });
      })
      .catch(() => {
        /* the next mount retries; a failed claim never blocks the app */
      });
  }, [announce, claim, wallet?.canClaimToday, wallet?.signedIn]);

  return wallet;
}

/** Rate labels shared by the AI Hub and the coin hub. */
export const AI_RATE_COPY = {
  archive: {
    name: "Archive AI",
    note: "Free for Pro and Ultra · 5 coins per 20-minute session on Standard",
  },
  henderson: {
    name: "Henderson AI",
    note: "20 coins Standard · 10 Pro · 5 Ultra (per 20-minute session)",
  },
  harrington: {
    name: "Harrington AI",
    note: "50 coins Standard · 20 Pro · 10 Ultra (per 20-minute session)",
  },
} as const;
