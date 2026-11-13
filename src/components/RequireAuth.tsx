import { Link, Navigate, useLocation } from "react-router";
import { useMutation } from "convex/react";
import { useCallback, useEffect, useRef, useState } from "react";
import { Ghost, LogIn, RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { api } from "@/convex/_generated/api";
import { useAuth } from "@/hooks/use-auth";
import {
  clearGuestEntrance,
  isGuestEntrancePending,
  markGuestEntrancePending,
  markGuestSessionActive,
} from "@/lib/guest-session";

/** How long a settling guest entrance is held open before the guard starts its
 *  own, so a genuinely failed tap never spins forever. */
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
 * Signed out is not an error state. A visitor who reaches a protected route
 * without a session is quietly given the same temporary Guest account the
 * landing page's "Guest Account" button creates — an anonymous Convex Auth
 * session plus the server-allocated `@guest_N` handle — and continues into the
 * app. The old behaviour (redirect to `/auth`) is what produced both reported
 * loops: opening the platform bounced to the sign-in chooser, and a guest whose
 * session was still settling was thrown back to `/auth` again and again.
 *
 * `/auth` is only ever reached by an explicit choice, which is why the failure
 * panel below offers it as a button rather than as a redirect.
 */
export function RequireAuth({ children, guestAccess = true }: RequireAuthProps) {
  const { isAuthenticated, isLoading, signIn } = useAuth();
  const claimGuestTag = useMutation(api.profile.claimGuestTag);
  const location = useLocation();

  // A Guest Account tap on the landing page marks its entrance while
  // `useConvexAuth()` catches up. Hold the requested route open for it.
  const [holding, setHolding] = useState(() => isGuestEntrancePending());
  const [failed, setFailed] = useState(false);
  const attempted = useRef(false);

  useEffect(() => {
    if (isAuthenticated) {
      clearGuestEntrance();
      setHolding(false);
      return;
    }
    if (!holding) return;
    const timeout = setTimeout(() => {
      clearGuestEntrance();
      setHolding(false);
    }, GUEST_ENTRANCE_GRACE_MS);
    return () => clearTimeout(timeout);
  }, [holding, isAuthenticated]);

  /**
   * Mint the temporary guest identity.
   *
   * Both markers are written *before* the first await: `GuestSessionGuard`
   * tears down any guest session it did not see created in this document, and
   * the reactive `currentUser` query can flip to the new row on the same tick
   * `signIn` resolves — recording the markers afterwards would race that guard
   * and wipe the session it had just created.
   */
  const enterAsGuest = useCallback(async () => {
    markGuestSessionActive();
    markGuestEntrancePending();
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
    } finally {
      clearGuestEntrance();
    }
  }, [signIn, claimGuestTag]);

  const runGuestEntry = useCallback(async () => {
    try {
      await enterAsGuest();
      setFailed(false);
    } catch {
      clearGuestEntrance();
      setFailed(true);
    }
  }, [enterAsGuest]);

  useEffect(() => {
    if (!guestAccess) return;
    if (isLoading || isAuthenticated || holding || failed) return;
    if (attempted.current) return;
    attempted.current = true;
    void runGuestEntry();
  }, [guestAccess, isLoading, isAuthenticated, holding, failed, runGuestEntry]);

  if (isLoading) {
    return (
      <div className="flex h-dvh items-center justify-center bg-background">
        <div className="text-muted-foreground text-sm">Verifying session…</div>
      </div>
    );
  }

  if (isAuthenticated) return <>{children}</>;

  if (holding) {
    return (
      <div className="flex h-dvh items-center justify-center bg-background">
        <div className="text-muted-foreground text-sm">
          Preparing your Guest session…
        </div>
      </div>
    );
  }

  // Account-only surface: back to the landing page, never a forced sign-in.
  if (!guestAccess) return <Navigate to="/" replace />;

  if (failed) {
    const returnTo = `${location.pathname}${location.search}${location.hash}`;
    return (
      <div className="flex h-dvh items-center justify-center bg-background p-6">
        <div className="w-full max-w-sm space-y-4 text-center">
          <Ghost className="mx-auto size-8 text-muted-foreground" />
          <div className="space-y-1">
            <p className="text-sm font-semibold">Guest mode could not start</p>
            <p className="text-xs leading-5 text-muted-foreground">
              The connection dropped while opening your temporary session.
              Nothing was saved — try again, or sign in with an account.
            </p>
          </div>
          <div className="grid gap-2">
            <Button
              type="button"
              className="w-full gap-2"
              onClick={() => {
                // Claim the single attempt first, so the effect below does not
                // start a second, parallel anonymous sign-in.
                attempted.current = true;
                setFailed(false);
                void runGuestEntry();
              }}
            >
              <RefreshCw className="size-4" />
              Try Guest Mode again
            </Button>
            <Button asChild variant="outline" className="w-full gap-2">
              <Link to={`/auth?returnTo=${encodeURIComponent(returnTo)}&mode=signIn`}>
                <LogIn className="size-4" />
                Sign In
              </Link>
            </Button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="flex h-dvh items-center justify-center bg-background">
      <div className="text-muted-foreground text-sm">Entering Guest Mode…</div>
    </div>
  );
}

export default function RequireAuthDefault({ children }: { children: React.ReactNode }) {
  return <RequireAuth>{children}</RequireAuth>;
}
