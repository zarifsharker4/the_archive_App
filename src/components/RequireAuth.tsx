import { Navigate, useLocation } from "react-router";
import { useAuth } from "@/hooks/use-auth";
import {
  clearGuestEntrance,
  isGuestEntrancePending,
} from "@/lib/guest-session";
import { useEffect } from "react";

/** How long a settling guest entrance is held open before the normal
 *  redirect takes over (a genuinely failed tap must not spin forever). */
const GUEST_ENTRANCE_GRACE_MS = 4000;

export function RequireAuth({ children }: { children: React.ReactNode }) {
  const { isAuthenticated, isLoading } = useAuth();
  const location = useLocation();

  // A Guest Account tap that just minted its session is still settling:
  // `signIn("anonymous")` resolves a beat before `useConvexAuth()` flips
  // `isAuthenticated`. During that beat this guard used to redirect the
  // fresh guest straight to `/auth` — the unwanted sign-in detour. While an
  // entrance is marked pending we hold the requested route open instead.
  const entrancePending = isGuestEntrancePending();

  useEffect(() => {
    if (!entrancePending) return;
    if (isAuthenticated) {
      // Auth landed — release the route on the spot.
      clearGuestEntrance();
      return;
    }
    const timeout = setTimeout(clearGuestEntrance, GUEST_ENTRANCE_GRACE_MS);
    return () => clearTimeout(timeout);
  }, [entrancePending, isAuthenticated]);

  if (isLoading) {
    return (
      <div className="flex h-dvh items-center justify-center bg-background">
        <div className="text-muted-foreground text-sm">Verifying session…</div>
      </div>
    );
  }

  if (!isAuthenticated) {
    // Hold the settling guest entrance open on the page the visitor reached,
    // rather than performing the sign-in detour below.
    if (entrancePending) {
      return (
        <div className="flex h-dvh items-center justify-center bg-background">
          <div className="text-muted-foreground text-sm">
            Preparing your Guest session…
          </div>
        </div>
      );
    }

    // Preserve the exact requested path (plus any query/hash) so a signed-out
    // visitor lands back where they were headed after signing in. Rendered as
    // a `<Navigate>` element: navigating imperatively from inside render is a
    // state update during render, which React 19 flags and can discard.
    const returnTo = `${location.pathname}${location.search}${location.hash}`;
    return (
      <Navigate to={`/auth?returnTo=${encodeURIComponent(returnTo)}`} replace />
    );
  }

  return <>{children}</>;
}

export default function RequireAuthDefault({ children }: { children: React.ReactNode }) {
  return <RequireAuth>{children}</RequireAuth>;
}
