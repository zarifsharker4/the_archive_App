import { Link, Navigate, useLocation, useNavigate } from "react-router";
import { useMutation } from "convex/react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { Ghost, Loader2, RefreshCw, ShieldAlert, UserPlus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { api } from "@/convex/_generated/api";
import { useAuth } from "@/hooks/use-auth";
import { useAccounts } from "@/lib/account-context";
import { clearAccountSwitchMarker, readAccountSwitchMarker } from "@/lib/accounts";
import { SlotAvatar } from "@/components/archive/bits";
import { AAccountPinGate } from "@/components/auth/AAccountPinGate";
import { cn } from "@/lib/utils";
import {
  clearGuestEntrance,
  isGuestEntrancePending,
  markGuestEntrancePending,
  markGuestSessionActive,
} from "@/lib/guest-session";

/** How long a settling guest entrance is held open before the gate gives up. */
const GUEST_ENTRANCE_GRACE_MS = 4000;

interface RequireAuthProps {
  children: React.ReactNode;
  /**
   * Enter a throwaway Guest session for a signed-out visitor instead of sending
   * them to the account screen.
   *
   * The main app is open to everyone: `/auth` is a destination the visitor
   * chooses ("Sign In" / "Create Account"), never a wall the router imposes.
   * Only surfaces that genuinely cannot work without an account pass `false`.
   */
  guestAccess?: boolean;
}

/**
 * Route guard for the Archive.
 *
 * ## What changed and why
 *
 * This guard used to **mint a Guest session automatically** for any signed-out
 * visitor on a protected route. That was the root cause of the reported account
 * switching bug: `switchAccount` writes a saved token and reloads, but a saved
 * token can be expired or the backend can reject it. The reload then landed
 * signed out — and the guard silently created `@guest_N` instead of restoring
 * the account the visitor picked. The tray appeared to "switch to a guest", and
 * because the guest was created inside the destination document it survived for
 * that tab.
 *
 * The guard is now explicit:
 *   - signed in → render the route;
 *   - a guest entrance that *the visitor started on purpose* is still settling →
 *     hold the route open briefly (the marker from `lib/guest-session.ts`);
 *   - otherwise → show a real entry gate with Sign In, Create Account and
 *     Continue as Guest. A guest session is only ever created by pressing that
 *     button.
 *
 * When a switch marker is present (`archive.account.switch`), the gate names the
 * slot whose saved session could not be restored and sends the visitor to the
 * sign-in screen for it, so switching between valid accounts never defaults to
 * a guest.
 */
export function RequireAuth({ children, guestAccess = true }: RequireAuthProps) {
  const { isAuthenticated, isLoading, signIn } = useAuth();
  const claimGuestTag = useMutation(api.profile.claimGuestTag);
  const location = useLocation();
  const navigate = useNavigate();
  const { accounts, switchTo } = useAccounts();

  // Read once per load: the marker describes the switch that caused this load.
  const switchMarker = useMemo(() => readAccountSwitchMarker(), []);

  // A Guest Account tap on the landing page (or the gate below) marks its
  // entrance while `useConvexAuth()` catches up.
  const [holding, setHolding] = useState(() => isGuestEntrancePending());
  const [guestBusy, setGuestBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [resumingId, setResumingId] = useState<string | null>(null);

  useEffect(() => {
    if (isAuthenticated) {
      clearGuestEntrance();
      // The picked account is live again (or the visitor signed in fresh):
      // nothing is left to explain on the next load. The marker is an external
      // system (sessionStorage), which is exactly what an effect is for; the
      // `holding` is released in a timer callback (not synchronously inside
      // the effect) so a later sign-out does not leave the gate stuck on the
      // "Preparing your Guest session…" state.
      clearAccountSwitchMarker();
      const release = window.setTimeout(() => setHolding(false), 0);
      return () => window.clearTimeout(release);
    }
    if (!holding) return;
    const timeout = setTimeout(() => {
      clearGuestEntrance();
      setHolding(false);
    }, GUEST_ENTRANCE_GRACE_MS);
    return () => clearTimeout(timeout);
  }, [holding, isAuthenticated]);

  /**
   * Mint the temporary guest identity — **only** from an explicit tap.
   *
   * Both markers are written before the first await: `GuestSessionGuard` tears
   * down any guest session it did not see created in this document, and the
   * reactive `currentUser` query can flip on the same tick `signIn` resolves.
   */
  const runGuestEntry = useCallback(async () => {
    if (guestBusy) return;
    setGuestBusy(true);
    setError(null);
    markGuestSessionActive();
    markGuestEntrancePending();
    try {
      try {
        await signIn("anonymous");
      } catch {
        // A cold WebView often fails the very first auth bootstrap only.
        await new Promise((resolve) => setTimeout(resolve, 400));
        await signIn("anonymous");
      }
      try {
        // The server allocates `@guest_N`; the gate retries if this beat is lost.
        await claimGuestTag({});
      } catch {
        /* OnboardingTag owns the retry */
      }
      clearGuestEntrance();
    } catch {
      clearGuestEntrance();
      setError(
        "Guest mode could not start. Check the connection and try again, or sign in with an account.",
      );
    } finally {
      setGuestBusy(false);
    }
  }, [guestBusy, signIn, claimGuestTag]);

  /**
   * Resume a slot saved on this device without leaving the gate.
   *
   * A successful switch reloads into the account. A slot that needs a fresh
   * sign-in is routed to `/auth` with the reason in the query string — it is
   * never replaced by a guest session.
   */
  const resumeAccount = (accountId: string) => {
    if (resumingId) return;
    setResumingId(accountId);
    const result = switchTo(accountId, null);
    if (result === "switched") return; // the page is reloading
    setResumingId(null);
    if (result === "needs-signin" || result === "expired") {
      navigate(
        `/auth?flow=signIn&reason=${result}&returnTo=${encodeURIComponent(
          `${location.pathname}${location.search}`,
        )}`,
      );
      return;
    }
    setError("That saved account is no longer on this device. Add it again.");
  };

  if (isLoading) {
    return (
      <div className="flex h-dvh items-center justify-center bg-background">
        <div className="flex items-center gap-2 text-sm text-muted-foreground">
          <Loader2 className="size-4 animate-spin" />
          Verifying session…
        </div>
      </div>
    );
  }

  // Signed in: the A_ccount PIN gate runs first. A new or older account that
  // has no six-digit PIN yet must set one before any app surface opens; guest
  // sessions and signed-out visitors pass straight through.
  if (isAuthenticated)
    return <AAccountPinGate>{children}</AAccountPinGate>;

  if (holding) {
    return (
      <div className="flex h-dvh items-center justify-center bg-background">
        <div className="text-sm text-muted-foreground">
          Preparing your Guest session…
        </div>
      </div>
    );
  }

  // Account-only surface: back to the landing page, never a forced sign-in.
  if (!guestAccess) return <Navigate to="/" replace />;

  const returnTo = `${location.pathname}${location.search}${location.hash}`;
  const authBase = `/auth?returnTo=${encodeURIComponent(returnTo)}`;

  return (
    <div className="relative flex min-h-dvh items-center justify-center overflow-hidden bg-background p-5">
      <div className="bg-grid pointer-events-none absolute inset-0 opacity-60" />
      <div className="pointer-events-none absolute -top-40 left-1/2 h-96 w-[46rem] -translate-x-1/2 rounded-full bg-primary/12 blur-[130px]" />

      <div className="relative w-full max-w-md space-y-3">
        <div className="glass scanlines rounded-2xl border p-5">
          <div className="flex items-center gap-2">
            <span className="flex size-9 items-center justify-center rounded-xl border border-primary/30 bg-primary/10 text-primary">
              <ShieldAlert className="size-4" />
            </span>
            <div className="min-w-0">
              <p className="text-base font-semibold tracking-tight">
                {switchMarker ? "Switch interrupted" : "Enter the Archive"}
              </p>
              <p className="font-mono text-[10px] uppercase tracking-widest text-muted-foreground">
                pick how you want to continue
              </p>
            </div>
          </div>

          {switchMarker && (
            <div className="mt-4 rounded-xl border border-[var(--neon-2)]/40 bg-[color-mix(in_oklab,var(--neon-2)_8%,transparent)] p-3">
              <p className="text-xs font-semibold text-[var(--neon-2)]">
                {switchMarker.tag || "That account"} could not be restored
              </p>
              <p className="mt-0.5 text-[11px] leading-5 text-muted-foreground">
                Its saved session on this device has expired. Sign in again to
                continue as that account — you have not been signed in as a
                guest.
              </p>
            </div>
          )}

          {accounts.length > 0 && (
            <div className="mt-4">
              <p className="mb-1.5 px-1 font-mono text-[10px] uppercase tracking-widest text-muted-foreground">
                Saved on this device
              </p>
              <div className="flex flex-col gap-1.5">
                {accounts.map((acct) => (
                  <button
                    key={acct.id}
                    type="button"
                    onClick={() => resumeAccount(acct.id)}
                    disabled={resumingId !== null}
                    className={cn(
                      "flex w-full items-center gap-2.5 rounded-lg border border-border bg-card/50 px-2.5 py-2 text-left transition-colors",
                      "hover:border-primary/40 hover:bg-primary/5 disabled:opacity-60",
                    )}
                  >
                    <SlotAvatar
                      tag={acct.tag}
                      avatar={acct.avatar}
                      label={acct.label}
                      className="size-8 text-[9px]"
                    />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate font-mono text-xs font-semibold">
                        {acct.tag}
                      </span>
                      <span className="block truncate text-[10px] text-muted-foreground">
                        {acct.label}
                      </span>
                    </span>
                    {resumingId === acct.id ? (
                      <Loader2 className="size-4 shrink-0 animate-spin text-primary" />
                    ) : (
                      <span className="shrink-0 font-mono text-[10px] text-primary">
                        Resume
                      </span>
                    )}
                  </button>
                ))}
              </div>
            </div>
          )}

          <div className="mt-4 grid gap-2">
            <Button asChild className="w-full justify-center gap-2">
              <Link to={`${authBase}&flow=signIn${switchMarker ? "&reason=switch" : ""}`}>
                Sign In
              </Link>
            </Button>
            <Button asChild variant="outline" className="w-full justify-center gap-2">
              <Link to={`${authBase}&flow=signUp`}>
                <UserPlus className="size-4" />
                Create Account
              </Link>
            </Button>
            <Button
              type="button"
              variant="secondary"
              className="w-full justify-center gap-2"
              disabled={guestBusy}
              aria-busy={guestBusy || undefined}
              onClick={() => void runGuestEntry()}
            >
              {guestBusy ? (
                <Loader2 className="size-4 animate-spin" />
              ) : (
                <Ghost className="size-4" />
              )}
              Continue as Guest
            </Button>
          </div>

          {error && (
            <div
              role="alert"
              className="mt-3 rounded-lg bg-destructive/10 px-3 py-2 text-xs text-destructive"
            >
              {error}
              <button
                type="button"
                className="mt-1 flex items-center gap-1 font-semibold underline"
                onClick={() => void runGuestEntry()}
              >
                <RefreshCw className="size-3" /> Try Guest Mode again
              </button>
            </div>
          )}

          <p className="mt-3 text-center text-[10px] leading-4 text-muted-foreground">
            Guest sessions are temporary: closing the tab deletes the guest
            account and everything it created. Guests never appear in the
            account switcher.
          </p>
        </div>

        <div className="text-center">
          <Link
            to="/"
            className="font-mono text-[11px] text-muted-foreground transition-colors hover:text-primary"
          >
            ← back to the archive
          </Link>
        </div>
      </div>
    </div>
  );
}

export default function RequireAuthDefault({
  children,
}: {
  children: React.ReactNode;
}) {
  return <RequireAuth>{children}</RequireAuth>;
}
