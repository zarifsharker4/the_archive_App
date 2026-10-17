import { useAuthActions } from "@convex-dev/auth/react";
import { useMutation, useQuery } from "convex/react";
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
 * Three teardown paths, all ending in a complete local purge plus a server-side
 * sweep of the temporary account:
 *
 *   1. **On unload** — `pagehide` / `beforeunload` fire for a tab close, a
 *      refresh and a real navigation away (but not for a back-forward-cache
 *      freeze, which is not a teardown). Local state is destroyed on the spot
 *      and `guestCleanup.leave` asks the backend to delete the guest account
 *      and everything it created.
 *   2. **On the next load** — a guest token still in storage when a *different*
 *      document starts is by definition an inherited session (refresh, restored
 *      tab, or a close where the unload handler could not finish). It is left
 *      behind server-side, purged locally and signed out before anything
 *      renders.
 *   3. **While the tab is alive** — a heartbeat stamps `users.lastSeenAt` every
 *      minute. If the tab disappears without either teardown firing, the
 *      presence-timeout cron sweeps the account after 15 minutes.
 *
 * The document-scoped marker from `lib/guest-session.ts` is what keeps the
 * intentional guest sign-in — which happens inside a single document load —
 * from being torn down the instant it is created.
 */
export function GuestSessionGuard() {
  const user = useQuery(api.users.currentUser);
  const { signOut } = useAuthActions();
  const navigate = useNavigate();
  const heartbeat = useMutation(api.guestCleanup.heartbeat);
  const leave = useMutation(api.guestCleanup.leave);
  const guest = isGuestUser(user);
  const guestRef = useRef(false);
  const handledRef = useRef(false);

  useEffect(() => {
    guestRef.current = guest;
  }, [guest]);

  // A guest session inherited from an earlier document load is a leftover.
  useEffect(() => {
    if (!user || handledRef.current) return;
    if (!isGuestUser(user)) return;
    if (isGuestSessionFromThisDocument()) return;
    handledRef.current = true;
    void (async () => {
      // Delete the inherited temporary account (and its content) server-side
      // while the session still exists — this is the reliable half of the
      // tab-close cleanup, because the previous document's `pagehide` request
      // may never have reached the backend.
      try {
        await leave({});
      } catch {
        /* the presence timeout still sweeps it */
      }
      await purgeGuestLocalState();
      try {
        await signOut();
      } catch {
        /* the session may already be unusable */
      }
      navigate("/", { replace: true });
    })();
  }, [user, signOut, navigate, leave]);

  // Presence: a guest tab pings while it is visible, so the backend can tell
  // a live session from an abandoned one.
  useEffect(() => {
    if (!guest) return;
    let stopped = false;
    const beat = () => {
      if (stopped || document.visibilityState !== "visible") return;
      void heartbeat({}).catch(() => {
        /* offline — the next beat retries */
      });
    };
    beat();
    const timer = window.setInterval(beat, 60_000);
    const onVisibility = () => {
      if (document.visibilityState === "visible") beat();
    };
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      stopped = true;
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [guest, heartbeat]);

  // Tab close / refresh / navigate away: wipe locally and ask the server to
  // sweep the temporary account now. Both calls are best-effort — the presence
  // timeout is the guaranteed path.
  useEffect(() => {
    const teardown = () => {
      if (!guestRef.current) return;
      void leave({}).catch(() => {
        /* the presence timeout still sweeps it */
      });
      void purgeGuestLocalState();
    };
    const onPageHide = (event: PageTransitionEvent) => {
      if (event.persisted) return;
      teardown();
    };
    const onBeforeUnload = () => teardown();
    window.addEventListener("pagehide", onPageHide);
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => {
      window.removeEventListener("pagehide", onPageHide);
      window.removeEventListener("beforeunload", onBeforeUnload);
    };
  }, [leave]);

  return null;
}
