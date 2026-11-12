import { api } from "@/convex/_generated/api";
import { useAuthActions } from "@convex-dev/auth/react";
import { useConvexAuth, useQuery } from "convex/react";
import { signOutFirebase } from "@/lib/firebase-auth";

export function useAuth() {
  const { isLoading: isAuthLoading, isAuthenticated } = useConvexAuth();
  const user = useQuery(api.users.currentUser);
  const { signIn, signOut } = useAuthActions();

  // Derive isLoading directly from the dependencies instead of managing separate state
  const isLoading = isAuthLoading || user === undefined;

  /**
   * Sign out of both layers.
   *
   * The Archive session lives on Convex, but identity now comes from Firebase:
   * leaving the Firebase session behind would silently re-authenticate the
   * account on the next visit (or let `checkVerification()` bridge it again),
   * so both are cleared together.
   */
  const signOutBoth = async () => {
    await signOutFirebase();
    await signOut();
  };

  return {
    isLoading,
    isAuthenticated,
    user,
    signIn,
    signOut: signOutBoth,
  };
}
