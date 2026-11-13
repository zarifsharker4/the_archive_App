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
   * Identity is the Brevo 6-digit code (`email-otp`), verified inside Convex
   * Auth, so there is no second identity stack to clear: signing out of the
   * Convex session is the whole sign-out and nothing can silently re-open it on
   * the next visit.
   */
  return {
    isLoading,
    isAuthenticated,
    user,
    signIn,
    signOut,
  };
}
