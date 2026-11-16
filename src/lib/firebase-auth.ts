import {
  GithubAuthProvider,
  GoogleAuthProvider,
  getRedirectResult,
  signInWithPopup,
  signInWithRedirect,
  signOut,
  type AuthProvider,
  type User,
} from "firebase/auth";
import { firebaseAuth } from "./firebase";

/**
 * Firebase Google / GitHub sign-in.
 *
 * These are the only two account providers the Archive accepts. Both are
 * enabled in the Firebase console (`thearchiveapp-vercel-app`), and both are
 * federated through Firebase Authentication so this module never has to know a
 * client secret: the browser obtains a Firebase ID token and
 * `signIn("firebase", { idToken })` exchanges it for the Convex session every
 * backend rule already reads.
 *
 * Popups are used where they work. If a browser blocks the popup (or the app is
 * running in a WebView that cannot open one), the flow falls back to a redirect
 * and `completeRedirectSignIn` finishes it when the page comes back.
 */

export type OAuthProviderId = "google" | "github";

export const OAUTH_PROVIDERS: readonly {
  id: OAuthProviderId;
  label: string;
}[] = [
  { id: "google", label: "Google" },
  { id: "github", label: "GitHub" },
];

function providerFor(id: OAuthProviderId): AuthProvider {
  const provider =
    id === "google" ? new GoogleAuthProvider() : new GithubAuthProvider();
  // Google: always let the visitor choose which inbox to use, instead of
  // silently reusing the last account.
  if (provider instanceof GoogleAuthProvider) {
    provider.setCustomParameters({ prompt: "select_account" });
  }
  return provider;
}

function errorCode(err: unknown): string {
  return (err as { code?: string } | null)?.code ?? "";
}

/**
 * Start a Google/GitHub sign-in.
 *
 * Returns the signed-in Firebase user, or `null` when the visitor dismissed the
 * popup (no error worth showing) or when the flow is continuing through a
 * redirect — in which case the page is navigating away and
 * `completeRedirectSignIn` will finish the job.
 */
export async function signInWithOAuth(
  id: OAuthProviderId,
): Promise<User | null> {
  const provider = providerFor(id);
  try {
    const result = await signInWithPopup(firebaseAuth, provider);
    return result.user;
  } catch (err) {
    const code = errorCode(err);
    if (code === "auth/popup-closed-by-user" || code === "auth/cancelled-popup-request") {
      return null;
    }
    if (
      code === "auth/popup-blocked" ||
      code === "auth/operation-not-supported-in-this-environment" ||
      code === "auth/web-storage-unsupported"
    ) {
      await signInWithRedirect(firebaseAuth, provider);
      return null;
    }
    throw err;
  }
}

/** Finish a redirect-based sign-in after the browser returns to the app. */
export async function completeRedirectSignIn(): Promise<User | null> {
  const result = await getRedirectResult(firebaseAuth);
  return result?.user ?? null;
}

/** Fresh ID token for the Convex session exchange. */
export async function firebaseIdToken(
  user: User,
  forceRefresh = true,
): Promise<string> {
  return await user.getIdToken(forceRefresh);
}

/** Clear the Firebase session (local persistence included). */
export async function signOutFirebase(): Promise<void> {
  try {
    if (firebaseAuth.currentUser) await signOut(firebaseAuth);
  } catch {
    /* an already-signed-out client is not an error */
  }
}

/**
 * A sentence a visitor can act on for every Firebase error this flow can hit.
 * The two setup failures (provider disabled, domain not authorized) name the
 * exact Firebase console screen, because they are configuration problems, not
 * user mistakes.
 */
export function oauthErrorMessage(err: unknown): string {
  switch (errorCode(err)) {
    case "auth/operation-not-allowed":
      return "That sign-in method is not enabled in Firebase yet. Enable Google and GitHub under Authentication → Sign-in method.";
    case "auth/unauthorized-domain":
      return "This domain is not authorized in Firebase. Add it under Authentication → Settings → Authorized domains.";
    case "auth/account-exists-with-different-credential":
      return "That email already signs in with a different provider. Use the provider you signed up with.";
    case "auth/popup-blocked":
      return "Your browser blocked the sign-in window. Allow pop-ups for this site and try again.";
    case "auth/network-request-failed":
      return "Network error. Check your connection and try again.";
    case "auth/user-disabled":
      return "This account has been disabled.";
    case "auth/too-many-requests":
      return "Too many attempts. Wait a moment and try again.";
    case "auth/internal-error":
      return "Firebase could not complete the sign-in. Try again.";
    default:
      return err instanceof Error && err.message
        ? err.message
        : "That sign-in did not work. Try again.";
  }
}
