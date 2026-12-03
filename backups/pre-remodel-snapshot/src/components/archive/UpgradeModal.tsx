import { useState } from "react";
import { useMutation, useQuery } from "convex/react";
import { KeyRound, Loader2, ShieldCheck, UserX } from "lucide-react";
import { toast } from "sonner";
import { api } from "@/convex/_generated/api";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";

/**
 * The one upgrade path for a locked Pro module.
 *
 * This modal replaces the old "click Unlock and the editor opens" behaviour.
 * It never grants access itself: it asks the backend to redeem a referral
 * token or today's 4-digit daily PIN (`referrals.redeemPremium`), and the
 * studio only re-renders once `entitlements.proStatus` reports `isPro: true`.
 * Closing the dialog changes nothing.
 *
 * Guests may redeem a day-scoped One-Time / Daily PIN (the server accepts it)
 * but not a permanent One-Time Link, because a guest identity is deleted when
 * the tab closes. The modal mirrors that contract exactly.
 */
export function UpgradeModal({
  open,
  onOpenChange,
  feature = "this studio",
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  feature?: string;
}) {
  const status = useQuery(api.entitlements.proStatus);
  const redeem = useMutation(api.referrals.redeemPremium);
  const [mode, setMode] = useState<"pin" | "link">("pin");
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const isGuest = status?.isGuest ?? false;
  const revoked = status?.reason === "revoked";
  const expired = status?.reason === "expired";
  const standardMode = status?.reason === "standard";

  const submit = async () => {
    const value = code.trim();
    if (mode === "pin" ? value.length !== 4 : value.length < 16) return;
    setBusy(true);
    setError(null);
    try {
      const result = await redeem({ code: value });
      if (!result.ok) {
        setError(result.error);
        return;
      }
      setCode("");
      toast.success("Premium unlocked — Pro tools are now active");
      onOpenChange(false);
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "Could not redeem that code. Check it and try again.",
      );
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-base">
            <ShieldCheck className="size-4 text-primary" />
            Unlock Pro access
          </DialogTitle>
          <DialogDescription>
            {feature} is a Pro-tier module. Premium is granted by a permanent
            One-Time Link or today's day-scoped One-Time / Daily PIN from the
            Dungeon Master — nothing else unlocks it.
          </DialogDescription>
        </DialogHeader>

        <>
          {isGuest && (
            <p className="flex items-start gap-2 rounded-lg border border-border bg-muted/30 px-3 py-2 text-xs text-muted-foreground">
              <UserX className="mt-0.5 size-4 shrink-0 text-amber-400" />
              This is a guest session. Today&apos;s 4-digit PIN works here for
              temporary Pro and reverts automatically when the day ends. A
              permanent One-Time Link needs a full account.
            </p>
          )}
          {revoked && (
            <p className="rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive">
              Premium was revoked on this account. Enter a fresh One-Time Link
              or today&apos;s PIN to restore it.
            </p>
          )}
          {expired && (
            <p className="rounded-lg border border-amber-400/40 bg-amber-400/10 px-3 py-2 text-xs text-amber-200">
              Today&apos;s temporary Pro has ended. Redeem a fresh PIN to
              continue.
            </p>
          )}
          {standardMode && (
            <p className="rounded-lg border border-border bg-muted/30 px-3 py-2 text-xs text-muted-foreground">
              A Premium grant is active but Standard mode is selected. Switch to
              Premium in Settings to reopen the Pro toolset.
            </p>
          )}

            <div className="flex gap-2">
              {(["pin", "link"] as const).map((option) => (
                <button
                  key={option}
                  type="button"
                  onClick={() => {
                    setMode(option);
                    setCode("");
                    setError(null);
                  }}
                  className={
                    "rounded-lg border px-3 py-1.5 font-mono text-xs transition-colors " +
                    (mode === option
                      ? "border-primary/70 bg-primary/10 text-primary"
                      : "border-border bg-card/50 text-muted-foreground hover:border-primary/40")
                  }
                >
                  {option === "pin" ? "One-Time / Daily PIN" : "One-Time Link"}
                </button>
              ))}
            </div>

            <p className="rounded-lg border border-border bg-muted/20 px-3 py-2 font-mono text-[10px] leading-4 text-muted-foreground">
              {mode === "pin"
                ? "Day-scoped PIN · one redemption per account · guest sessions allowed · Pro ends at midnight UTC."
                : "Permanent One-Time Link · single use · lifetime Pro · full accounts only."}
            </p>

            <div className="flex flex-col gap-2 sm:flex-row">
              <input
                value={code}
                onChange={(e) =>
                  setCode(
                    mode === "pin"
                      ? e.target.value.replace(/\D/g, "").slice(0, 4)
                      : e.target.value.trim(),
                  )
                }
                onKeyDown={(e) => {
                  if (e.key === "Enter") void submit();
                }}
                placeholder={
                  mode === "pin"
                    ? "4-digit One-Time / Daily PIN"
                    : "One-Time Link token"
                }
                aria-label={
                  mode === "pin" ? "One-Time or Daily PIN" : "One-Time Link token"
                }
                disabled={isGuest && mode === "link"}
                inputMode={mode === "pin" ? "numeric" : "text"}
                maxLength={mode === "pin" ? 4 : undefined}
                className="min-w-0 flex-1 rounded-lg border border-border bg-background px-3 py-2 font-mono text-sm outline-none focus:border-primary"
              />
              <Button
                type="button"
                onClick={() => void submit()}
                disabled={
                  busy ||
                  (isGuest && mode === "link") ||
                  (mode === "pin" ? code.length !== 4 : code.length < 16)
                }
                className="font-semibold"
              >
                {busy ? (
                  <Loader2 className="size-4 animate-spin" />
                ) : (
                  <KeyRound className="size-4" />
                )}
                Unlock
              </Button>
            </div>

            {error && (
              <p className="rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive">
                {error}
              </p>
            )}

            <p className="text-[11px] text-muted-foreground">
              Links are single-use and grant lifetime Pro. PINs are day-scoped
              and switch the account back to Standard when the day ends.
            </p>
        </>
      </DialogContent>
    </Dialog>
  );
}
