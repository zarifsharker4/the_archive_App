import { api } from "@/convex/_generated/api";
import { useConvexAuth, useQuery } from "convex/react";
import { useEffect, useRef } from "react";
import { useLocation, useNavigate } from "react-router";
import {
  consumeDeliberateSignOut,
  markSessionExpired,
} from "@/lib/session-expiry";

/**
 * Watches for a session that ends by itself.
 *
 * When the session goes away without a "Sign out" press, this writes the page
 * the person was on and opens the sign-in screen with one line: "Session
 * expired. Sign in again." After the new sign-in the flow returns to that same
 * page. A deliberate sign-out, a guest teardown and a signed-out first visit are
 * all silent.
 */
export function SessionExpiryWatcher() {
  const { isAuthenticated, isLoading } = useConvexAuth();
  const user = useQuery(api.users.currentUser);
  const navigate = useNavigate();
  const location = useLocation();

  const wasSignedIn = useRef(false);
  const wasGuest = useRef(false);
  const signedOut = useRef(false);

  // Remember the kind of account that was live, before it disappears.
  useEffect(() => {
    if (!user) return;
    wasGuest.current =
      user.isAnonymous === true || (user.tag ?? "").startsWith("@guest_");
  }, [user]);

  useEffect(() => {
    if (isLoading) return;

    if (isAuthenticated) {
      wasSignedIn.current = true;
      signedOut.current = false;
      return;
    }

    if (!wasSignedIn.current || signedOut.current) return;
    signedOut.current = true;
    wasSignedIn.current = false;

    if (wasGuest.current) {
      wasGuest.current = false;
      return;
    }
    if (consumeDeliberateSignOut()) return;

    const here = `${location.pathname}${location.search}`;
    const back = here.startsWith("/auth") ? "/dashboard" : here;
    markSessionExpired(back);
    if (!here.startsWith("/auth")) {
      navigate(`/auth?reason=expired&returnTo=${encodeURIComponent(back)}`, {
        replace: true,
      });
    }
  }, [isAuthenticated, isLoading, location.pathname, location.search, navigate]);

  return null;
}

export default SessionExpiryWatcher;
