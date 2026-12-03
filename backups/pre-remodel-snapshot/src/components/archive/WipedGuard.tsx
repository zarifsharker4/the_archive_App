import { useAuthActions } from "@convex-dev/auth/react";
import { useQuery } from "convex/react";
import { useEffect, useRef } from "react";
import { useNavigate } from "react-router";
import { api } from "@/convex/_generated/api";
import { purgeEverything } from "@/lib/purge";

/**
 * Wipe Guard (Section 1d).
 *
 * A wiped account has had its sessions terminated server-side, so `currentUser`
 * starts returning `null` even though the browser still holds a token. That
 * transition — signed in, then suddenly signed out — is the signal.
 *
 * On that signal we: sign out, destroy this device's local Archive data, and
 * bounce to the welcome screen. The result is a wiped account that sees itself
 * as a brand-new unauthenticated visitor with nothing retained.
 *
 * The `seenUser` ref is what makes this safe against false positives: on a cold
 * load of the landing page there is no previous session, so `currentUser === null`
 * is just "not signed in" and must trigger nothing.
 */
export function WipedGuard() {
  const current = useQuery(api.users.currentUser);
  const { signOut } = useAuthActions();
  const navigate = useNavigate();
  const seenUser = useRef(false);
  const reacting = useRef(false);

  useEffect(() => {
    if (current && current.tag) seenUser.current = true;
  }, [current]);

  useEffect(() => {
    if (current !== null) return;
    if (!seenUser.current) return;
    if (reacting.current) return;
    reacting.current = true;

    // Order matters: destroy local data first so it happens even if the
    // sign-out round trip is slow, and reset the guard so a re-render during
    // sign-out cannot start a second teardown.
    seenUser.current = false;
    void (async () => {
      await purgeEverything();
      try {
        await signOut();
      } catch {
        /* the session is already dead server-side */
      }
      navigate("/", { replace: true });
    })();
  }, [current, signOut, navigate]);

  return null;
}