import { useMutation, useQuery } from "convex/react";
import { api } from "@/convex/_generated/api";
import { BadgeCheck, Coins, Crown, Loader2, Link2, ShieldAlert } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Link, useNavigate, useParams } from "react-router";
import { useAuth } from "@/hooks/use-auth";
import { creditCoins } from "@/lib/economy";
import { toast } from "sonner";

/**
 * Link-only invitations — `?invite=<token>` and `/invite/<token>`.
 *
 * A link carries one grant chosen by the Master Owner in Master Controls:
 *   `none`     — plain invitation, no tier and no coins;
 *   `standard` — the Free tier on sign-up;
 *   `pro` / `ultra` — the paid plans;
 *   `coowner`  — the Co-Owner role (always Ultra and ad-exempt).
 *
 * It may also carry a free Archive Coins bonus. Coins are a device-local
 * economy (`src/lib/economy.ts`), so the browser credits them once the server
 * confirms the claim; reopening the same link never double-pays because the
 * claim is stamped in sessionStorage.
 */

/** Moves `/?invite=<token>` onto the dedicated route so the claim is visible. */
export function InviteQueryBridge() {
  const navigate = useNavigate();
  const [done, setDone] = useState(false);

  useEffect(() => {
    if (done) return;
    const token = new URLSearchParams(window.location.search).get("invite");
    if (!token) return;
    setDone(true);
    navigate(`/invite/${encodeURIComponent(token)}`, { replace: true });
  }, [done, navigate]);

  return null;
}

interface RedeemResult {
  label: string;
  plan: string;
  grant: string;
  coinBonus: number;
}

export function InviteRedeemPage() {
  const { token = "" } = useParams<{ token: string }>();
  const { user, isAuthenticated, isLoading } = useAuth();
  const info = useQuery(api.monetization.inviteInfo, { token });
  const redeem = useMutation(api.monetization.redeemInvite);
  const [result, setResult] = useState<RedeemResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const claimed = useRef<string | null>(null);

  /** Apply the server result: credit any coin bonus once per link/device. */
  const applyResult = (res: {
    label: string;
    plan: string;
    grant?: string;
    coinBonus?: number;
  }) => {
    const bonus = Math.max(0, Math.round(res.coinBonus ?? 0));
    const stamp = `archive.invite.claimed.${token}`;
    let credited = 0;
    if (bonus > 0 && user?.tag) {
      try {
        if (window.sessionStorage.getItem(stamp) !== String(bonus)) {
          const credit = creditCoins(
            user.tag,
            bonus,
            "invite",
            `Invitation bonus · ${res.label}`,
          );
          if (credit.ok) {
            credited = bonus;
            window.sessionStorage.setItem(stamp, String(bonus));
          }
        }
      } catch {
        /* private mode — the tier grant still stands */
      }
    }
    if (credited > 0) {
      toast.success(`+${credited} Archive Coins — invitation bonus`);
    }
    setResult({
      label: res.label,
      plan: res.plan,
      grant: res.grant ?? res.label,
      coinBonus: bonus,
    });
  };

  useEffect(() => {
    if (!isAuthenticated || !info?.valid || !token) return;
    if (claimed.current === token) return;
    claimed.current = token;
    setBusy(true);
    redeem({ token })
      .then((res) => applyResult(res))
      .catch((err: unknown) => {
        claimed.current = null;
        setError(err instanceof Error ? err.message : "Could not redeem this link");
      })
      .finally(() => setBusy(false));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [info, isAuthenticated, redeem, token]);

  return (
    <div className="mx-auto grid min-h-dvh w-full max-w-lg place-items-center px-4 py-10">
      <section className="glass w-full rounded-2xl border-primary/30 p-6 text-center">
        <span className="mx-auto grid size-12 place-items-center rounded-2xl border border-primary/40 bg-primary/10 text-primary">
          <Link2 className="size-5" />
        </span>
        <h1 className="mt-3 text-xl font-bold tracking-tight">
          The Archive invitation
        </h1>

        {isLoading || info === undefined ? (
          <p className="mt-4 flex items-center justify-center gap-2 font-mono text-xs text-muted-foreground">
            <Loader2 className="size-3.5 animate-spin" /> Checking the link…
          </p>
        ) : !info.valid ? (
          <div className="mt-4 space-y-2">
            <p className="flex items-center justify-center gap-1.5 text-sm text-destructive">
              <ShieldAlert className="size-4" />
              {info.reason === "revoked"
                ? "This invitation was revoked."
                : info.reason === "exhausted"
                  ? "This invitation has already been fully claimed."
                  : "This invitation link is not valid."}
            </p>
            <Link
              to="/dashboard"
              className="inline-flex rounded-lg border border-border px-4 py-2 text-sm font-semibold text-muted-foreground"
            >
              Go to the dashboard
            </Link>
          </div>
        ) : !isAuthenticated ? (
          <div className="mt-4 space-y-3">
            <p className="text-sm text-muted-foreground">
              This link grants{" "}
              <strong className="text-foreground">{info.grant}</strong>
              {info.coinBonus > 0 && (
                <>
                  {" "}plus{" "}
                  <strong className="text-foreground">{info.coinBonus} Archive Coins</strong>
                </>
              )}
              {" "}— no PIN needed. Sign in or continue as a guest, then reopen it.
            </p>
            <Link
              to="/auth"
              className="inline-flex items-center gap-2 rounded-lg bg-primary px-4 py-2.5 text-sm font-bold text-primary-foreground"
            >
              <Crown className="size-4" /> Sign in to claim
            </Link>
            {user?.tag ? null : (
              <p className="font-mono text-[10px] text-muted-foreground">
                token · {token.slice(0, 8)}…
              </p>
            )}
          </div>
        ) : busy ? (
          <p className="mt-4 flex items-center justify-center gap-2 font-mono text-xs text-muted-foreground">
            <Loader2 className="size-3.5 animate-spin" /> Applying your grant…
          </p>
        ) : result ? (
          <div className="mt-4 space-y-3">
            <p className="flex items-center justify-center gap-1.5 text-sm font-semibold text-emerald-300">
              <BadgeCheck className="size-4" /> {result.label} is now active on{" "}
              {user?.tag ?? "this account"}
            </p>
            {result.coinBonus > 0 && (
              <p className="flex items-center justify-center gap-1.5 font-mono text-[11px] text-amber-300">
                <Coins className="size-3.5" /> +{result.coinBonus} Archive Coins added to this device
              </p>
            )}
            <Link
              to="/dashboard"
              className="inline-flex items-center gap-2 rounded-lg bg-primary px-4 py-2.5 text-sm font-bold text-primary-foreground"
            >
              <Crown className="size-4" /> Open The Grid
            </Link>
          </div>
        ) : (
          <div className="mt-4 space-y-2">
            <p className="text-sm text-destructive">
              {error ?? "This link could not be redeemed."}
            </p>
            <button
              type="button"
              onClick={() => {
                claimed.current = null;
                setError(null);
                setBusy(true);
                redeem({ token })
                  .then((res) => applyResult(res))
                  .catch((err: unknown) =>
                    setError(err instanceof Error ? err.message : "Still not valid"),
                  )
                  .finally(() => setBusy(false));
              }}
              className="rounded-lg border border-primary/60 bg-primary/10 px-4 py-2 text-sm font-semibold text-primary"
            >
              Try again
            </button>
          </div>
        )}
      </section>
    </div>
  );
}
