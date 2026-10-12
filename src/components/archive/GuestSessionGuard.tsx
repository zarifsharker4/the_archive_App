import { useAuthActions } from "@convex-dev/auth/react";
import { useQuery } from "convex/react";
import { useEffect, useRef } from "react";
import { useNavigate } from "react-router";
import { api } from "@/convex/_generated/api";
import {
  isGuestSessionFromThisDocument,
  isGuestUser,
  purgeGuestLocalState,
} from "@/lib/guest-session";

/**
 * Guest sessions never survive the tab.
 *
 * Two teardown paths, both ending in a complete local purge plus a sign-out:
 *
 *   1. **On unload** — `pagehide` fires for a tab close, a refresh and a real
 *      navigation away (but not for a back-forward-cache freeze, which is not a
 *      teardown). Everything the guest session wrote to localStorage,
 *      sessionStorage, IndexedDB and the service-worker caches is destroyed on
 *      the spot.
 *   2. **On the next load** — a guest token still in storage when a *different*
 *      document starts is by definition an inherited session (refresh, restored
 *      tab, or a close where the unload handler could not finish). It is purged
 *      and signed out before anything renders.
 *
 * The document-scoped marker from `lib/guest-session.ts` is what keeps the
 * intentional guest sign-in — which happens inside a single document load —
 * from being torn down the instant it is created.
 */
export function GuestSessionGuard() {
  const user = useQuery(api.users.currentUser);
  const { signOut } = useAuthActions();
  const navigate = useNavigate();
  const guestRef = useRef(false);
  const handledRef = useRef(false);

  useEffect(() => {
    guestRef.current = isGuestUser(user);
  }, [user]);

  // A guest session inherited from an earlier document load is a leftover.
  useEffect(() => {
    if (!user || handledRef.current) return;
    if (!isGuestUser(user)) return;
    if (isGuestSessionFromThisDocument()) return;
    handledRef.current = true;
    void (async () => {
      await purgeGuestLocalState();
      try {
        await signOut();
      } catch {
        /* the session may already be unusable */
      }
      navigate("/", { replace: true });
    })();
  }, [user, signOut, navigate]);

  // Tab close / refresh / navigate away: wipe immediately.
  useEffect(() => {
    const onPageHide = (event: PageTransitionEvent) => {
      if (event.persisted) return;
      if (!guestRef.current) return;
      void purgeGuestLocalState();
    };
    window.addEventListener("pagehide", onPageHide);
    return () => window.removeEventListener("pagehide", onPageHide);
  }, []);

  return null;
}
