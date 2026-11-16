import { api } from "@/convex/_generated/api";
import { useAuthActions } from "@convex-dev/auth/react";
import { useConvexAuth, useQuery } from "convex/react";

export function useAuth() {
  const { isLoading: isAuthLoading, isAuthenticated } = useConvexAuth();
  const user = useQuery(api.users.currentUser);
  const { signIn, signOut } = useAuthActions();

  // Derive isLoading directly from the dependencies instead of managing separate state
  const isLoading = isAuthLoading || user === undefined;

  /**
   * Sign out.
   *
   * Identity is Google or GitHub through Firebase (`firebase`), verified inside
   * Convex Auth. Signing out also clears the Firebase client session so nothing
   * can silently re-open the archive on the next visit.
   */
  return {
    isLoading,
    isAuthenticated,
    user,
    signIn,
    signOut,
  };
}
