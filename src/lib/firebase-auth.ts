import {
  GithubAuthProvider,
  GoogleAuthProvider,
  RecaptchaVerifier,
  getRedirectResult,
  signInWithPhoneNumber,
  signInWithPopup,
  signInWithRedirect,
  signOut,
  type AuthProvider,
  type ConfirmationResult,
  type User,
} from "firebase/auth";
import { firebaseAuth } from "./firebase";
import { isNativeAndroidApp, startNativeOAuth } from "./native-auth";

/**
 * Firebase sign-in for Google and GitHub.
 *
 * Every method here produces a Firebase user. The screen then hands that user's
 * fresh ID token to the Convex `firebase` provider, which verifies the token and
 * mints the Archive session. Roles, @tags, entitlements and Dungeon Master
 * privileges are resolved from the Convex user row, exactly as before.
 *
 * The sign-in is a **redirect**, not a popup. The provider pages send
 * `Cross-Origin-Opener-Policy`, which cuts the `window.opener` link a popup
 * needs: the popup reached Google, the person signed in, and the Archive never
 * heard about it — the buttons stayed disabled for ever with no message. A
 * redirect hands the result back to `getRedirectResult` on the next page load,
 * so there is nothing to lose.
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
 * A popup is used first because modern browsers partition third-party storage:
 * the redirect result lives in the Firebase handler origin's storage and is no
 * longer readable when the browser comes back, so `getRedirectResult` returns
 * null and the sign-in silently lands back on the sign-in page. A popup is a
 * top-level window and hands the result straight back.
 *
 * If the browser blocks the popup, the flow falls back to a full-page redirect
 * (`completeRedirectSignIn` finishes it on return); the returned value is then
 * `null`, because the page is leaving for the provider.
 */
export async function signInWithOAuth(
  id: OAuthProviderId,
): Promise<User | null> {
  // Inside the Android app the provider runs in the phone's browser and comes
  // back through `thearchive://auth`; a WebView cannot finish this flow and
  // used to end on a blank white page.
  if (isNativeAndroidApp()) {
    startNativeOAuth(id);
    return null;
  }
  try {
    const result = await signInWithPopup(firebaseAuth, providerFor(id));
    return result.user;
  } catch (err) {
    const code = errorCode(err);
    const popupUnavailable =
      code === "auth/popup-blocked" ||
      code === "auth/operation-not-supported-in-this-environment" ||
      code === "auth/web-storage-unsupported";
    if (!popupUnavailable) throw err;
    await signInWithRedirect(firebaseAuth, providerFor(id));
    return null;
  }
}

/** Always use the full-page redirect (the Android browser relay needs it). */
export async function signInWithOAuthRedirect(
  id: OAuthProviderId,
): Promise<null> {
  await signInWithRedirect(firebaseAuth, providerFor(id));
  return null;
}

// ── Phone (SMS) ────────────────────────────────────────────────────────────
// One verifier and one pending confirmation at a time. The container element is
// remembered so its injected reCAPTCHA markup can be emptied on reset.

let phoneVerifier: RecaptchaVerifier | null = null;
let phoneConfirmation: ConfirmationResult | null = null;
let phoneContainer: HTMLElement | null = null;

/**
 * Send an SMS code to `phoneNumber` (E.164).
 *
 * Any previous verifier is cleared first, then a fresh invisible reCAPTCHA is
 * bound to `container`. Throws Firebase errors unchanged so the screen can map
 * them to actionable copy.
 */
export async function startPhoneSignIn(
  phoneNumber: string,
  container: HTMLElement,
): Promise<void> {
  resetPhoneSignIn();

  phoneContainer = container;
  const verifier = new RecaptchaVerifier(firebaseAuth, container, {
    size: "invisible",
    "expired-callback": () => {
      // A stale challenge can never be replayed; the visitor must resend.
      phoneConfirmation = null;
    },
  });
  phoneVerifier = verifier;

  try {
    phoneConfirmation = await signInWithPhoneNumber(
      firebaseAuth,
      phoneNumber,
      verifier,
    );
  } catch (err) {
    resetPhoneSignIn();
    throw err;
  }
}

/** Submit the SMS code for the pending verification. */
export async function confirmPhoneCode(code: string): Promise<User> {
  const confirmation = phoneConfirmation;
  if (!confirmation) {
    throw Object.assign(new Error("No SMS verification is in progress."), {
      code: "auth/invalid-verification-id",
    });
  }
  try {
    const result = await confirmation.confirm(code);
    resetPhoneSignIn();
    return result.user;
  } catch (err) {
    const codeName = errorCode(err);
    // An expired or already-spent verification has to be restarted; a wrong
    // code keeps the pending verification so the visitor can retry it.
    if (
      codeName === "auth/code-expired" ||
      codeName === "auth/invalid-verification-id"
    ) {
      resetPhoneSignIn();
    }
    throw err;
  }
}

/**
 * Tear down the reCAPTCHA verifier, pending verification and any widget markup.
 *
 * Safe to call repeatedly and on every terminal path: no stale iframe, badge or
 * challenge survives a retry, a cancelled attempt or a method switch.
 */
export function resetPhoneSignIn(): void {
  phoneConfirmation = null;
  const verifier = phoneVerifier;
  phoneVerifier = null;
  if (verifier) {
    try {
      verifier.clear();
    } catch {
      /* already detached by the page */
    }
  }
  if (phoneContainer) {
    try {
      phoneContainer.replaceChildren();
    } catch {
      /* the element left the document with its step */
    }
    phoneContainer = null;
  }
}

/** Finish a redirect-based Google/GitHub sign-in after the browser returns. */
let redirectResultPromise: Promise<User | null> | null = null;
export async function completeRedirectSignIn(): Promise<User | null> {
  // `getRedirectResult` is single-use. Caching the promise lets React's
  // development double-effect (and any retry) await the same answer instead of
  // consuming the result once and then reading null.
  if (!redirectResultPromise) {
    redirectResultPromise = getRedirectResult(firebaseAuth)
      .then((result) => result?.user ?? null)
      .catch((err) => {
        redirectResultPromise = null;
        throw err;
      });
  }
  return redirectResultPromise;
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
 * One plain sentence for a Google/GitHub failure, with the next step.
 *
 * Setup failures name the Firebase screen that fixes them, because they are
 * configuration problems and not something the visitor did. Everything else
 * says what to do next and never shows a raw Firebase code.
 */
export function oauthErrorMessage(err: unknown): string {
  switch (errorCode(err)) {
    case "auth/operation-not-allowed":
    case "auth/admin-restricted-operation":
      return "Google and GitHub sign-in are turned off in Firebase. Turn them on in Firebase → Authentication → Sign-in method, then try again.";
    case "auth/unauthorized-domain":
    case "auth/unauthorized-continue-uri":
      return "This site is not allowed in Firebase yet. Add thearchiveapp.vercel.app in Firebase → Authentication → Settings → Authorized domains, then try again.";
    case "auth/account-exists-with-different-credential":
      return "That email already signs in with the other provider. Use the same provider you used the first time.";
    case "auth/popup-blocked":
    case "auth/popup-closed-by-user":
    case "auth/cancelled-popup-request":
    case "auth/web-storage-unsupported":
      return "The sign-in did not finish. Try again, or sign in with a one-time email code below.";
    case "auth/network-request-failed":
      return "The connection dropped. Check your internet and try again.";
    case "auth/user-disabled":
      return "This account is disabled. Contact the owner of The Archive.";
    case "auth/too-many-requests":
      return "Too many attempts. Wait a minute, then try again.";
    case "auth/invalid-credential":
    case "auth/invalid-oauth-provider":
      return "That sign-in was refused. Try again, or use a one-time email code below.";
    default:
      return "The sign-in did not finish. Try again, or use a one-time email code below.";
  }
}
