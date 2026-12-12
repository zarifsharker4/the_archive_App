import {
  GithubAuthProvider,
  GoogleAuthProvider,
  RecaptchaVerifier,
  createUserWithEmailAndPassword,
  getRedirectResult,
  sendEmailVerification,
  signInWithEmailAndPassword,
  signInWithPhoneNumber,
  signInWithPopup,
  signInWithRedirect,
  signOut,
  type AuthProvider,
  type ConfirmationResult,
  type User,
} from "firebase/auth";
import { firebaseAuth } from "./firebase";

/**
 * Firebase sign-in for the four ways into the Archive.
 *
 * Every method below produces a Firebase user; the screen then hands that
 * user's fresh ID token to the Convex `firebase` provider, which verifies the
 * token and mints the Archive session. Roles, @tags, entitlements and Dungeon
 * Master privileges are still resolved from the Convex user row, exactly as
 * before.
 *
 *   • Google / GitHub — federated OAuth (popup, with a redirect fallback).
 *   • Email / password — Firebase email/password sign-in and registration.
 *   • Phone (SMS)      — Firebase phone sign-in with an invisible reCAPTCHA.
 *
 * The reCAPTCHA verifier is a single module-level instance on purpose: Firebase
 * only tolerates one on the page, and every new attempt must reuse a cleared
 * container instead of stacking widget iframes. `resetPhoneSignIn()` is called
 * on success, error, cancellation, method switch and unmount.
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

/** An error carrying a Firebase-style code, so one mapper handles every path. */
function codedError(code: string, message: string): Error {
  return Object.assign(new Error(message), { code });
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
    if (
      code === "auth/popup-closed-by-user" ||
      code === "auth/cancelled-popup-request"
    ) {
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

/** Sign in an existing email/password account. */
export async function signInWithEmailPassword(
  email: string,
  password: string,
): Promise<User> {
  const result = await signInWithEmailAndPassword(
    firebaseAuth,
    email.trim().toLowerCase(),
    password,
  );
  return result.user;
}

/**
 * Register a new email/password account.
 *
 * A verification email is requested in the background because only a verified
 * address may be linked to an Archive row that already exists for it. The
 * registration itself never waits on delivery: a mail failure is not a
 * registration failure, and the account can sign in immediately.
 */
export async function signUpWithEmailPassword(
  email: string,
  password: string,
): Promise<User> {
  const result = await createUserWithEmailAndPassword(
    firebaseAuth,
    email.trim().toLowerCase(),
    password,
  );
  void sendEmailVerification(result.user).catch(() => {
    /* delivery problems are surfaced by the fallback note, not by failing sign-up */
  });
  return result.user;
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
    throw codedError(
      "auth/invalid-verification-id",
      "No SMS verification is in progress.",
    );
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
 * A sentence a visitor can act on for Google/GitHub errors. The setup failures
 * (provider disabled, domain not authorized) name the exact Firebase console
 * screen, because they are configuration problems, not user mistakes.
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

/**
 * Human-readable copy for every email/password failure the flow can produce.
 *
 * The wrong-password and unknown-address cases share one sentence on purpose:
 * it never confirms which addresses have accounts, and both mean the same thing
 * to the visitor — check the pair, or create an account.
 */
export function emailAuthErrorMessage(err: unknown): string {
  switch (errorCode(err)) {
    case "auth/invalid-email":
    case "auth/missing-email":
      return "That email address is not valid. Check it and try again.";
    case "auth/wrong-password":
    case "auth/invalid-credential":
    case "auth/invalid-login-credentials":
    case "auth/user-not-found":
      return "That email and password did not match. Check them, or create a new account.";
    case "auth/email-already-in-use":
      return "That email already has an account. Sign in instead, or continue with Google or GitHub.";
    case "auth/weak-password":
      return "That password is too weak. Use at least 6 characters.";
    case "auth/missing-password":
      return "Enter your password.";
    case "auth/too-many-requests":
      return "Too many attempts. Wait a few minutes and try again, or use Google or GitHub.";
    case "auth/network-request-failed":
      return "Network error. Check your connection and try again.";
    case "auth/operation-not-allowed":
      return "Email & password sign-in is not enabled in Firebase yet. Enable Email/Password under Authentication → Sign-in method.";
    case "auth/unauthorized-domain":
      return "This domain is not authorized in Firebase. Add it under Authentication → Settings → Authorized domains.";
    case "auth/user-disabled":
      return "This account has been disabled.";
    case "auth/internal-error":
      return "Firebase could not complete the sign-in. Try again.";
    default:
      return oauthErrorMessage(err);
  }
}

/**
 * Human-readable copy for Phone (SMS) failures, including the reCAPTCHA and
 * quota cases that have no equivalent in the email flow.
 */
export function phoneAuthErrorMessage(err: unknown): string {
  switch (errorCode(err)) {
    case "auth/invalid-phone-number":
    case "auth/missing-phone-number":
      return "That phone number is not valid. Include the country code and check the digits.";
    case "auth/invalid-verification-code":
      return "That code is not correct. Check the SMS and try again.";
    case "auth/invalid-verification-id":
      return "That verification expired or was already used. Send a new code.";
    case "auth/code-expired":
      return "That code has expired. Send a new one.";
    case "auth/too-many-requests":
      return "Too many SMS requests from this device. Wait a few minutes before trying again.";
    case "auth/quota-exceeded":
      return "Firebase's daily SMS quota has been reached. Try again later, or use Email & password, Google, or GitHub.";
    case "auth/billing-not-enabled":
      return "Phone sign-in needs billing enabled on the Firebase project. Use Email & password, Google, or GitHub for now.";
    case "auth/captcha-check-failed":
    case "auth/invalid-app-credential":
    case "auth/missing-app-credential":
    case "auth/argument-error":
      return "reCAPTCHA could not verify this browser. Reload the page and try again; if it keeps happening, add this domain under Firebase Authentication → Settings → Authorized domains.";
    case "auth/operation-not-allowed":
      return "Phone sign-in is not enabled in Firebase yet. Enable Phone under Authentication → Sign-in method.";
    case "auth/unauthorized-domain":
      return "This domain is not authorized in Firebase. Add it under Authentication → Settings → Authorized domains.";
    case "auth/network-request-failed":
      return "Network error. Check your connection and try again.";
    case "auth/user-disabled":
      return "This account has been disabled.";
    case "auth/internal-error":
      return "Firebase could not complete the SMS sign-in. Try again.";
    default:
      return oauthErrorMessage(err);
  }
}
