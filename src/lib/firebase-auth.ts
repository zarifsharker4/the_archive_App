import {
  isSignInWithEmailLink,
  sendSignInLinkToEmail,
  signInWithEmailLink,
  signOut,
  type User,
} from "firebase/auth";
import { firebaseAuth } from "./firebase";

/**
 * Firebase native Email Link (passwordless) authentication.
 *
 * Firebase's email link is the only credential. The visitor enters an address,
 * Firebase mails a single-use link, and opening that link proves the inbox. What
 * the link then *means* depends on the flow the visitor explicitly picked on the
 * auth screen:
 *
 *   - "Sign In" only ever opens an account that already exists. A verified
 *     address without an Archive account never gets registered from here.
 *   - "Create Account" only ever registers. An address that already has an
 *     Archive account is sent back to the sign-in flow instead of being mixed
 *     into registration.
 *
 * The chosen flow travels with the link (`?mode=`), and the address has to
 * survive the round trip through the inbox, so both are kept in localStorage
 * until the link is opened. That is the only local state this flow needs; the
 * link itself carries the one-time credential.
 */

/** The two distinct entry points on the auth screen. */
export type AuthMode = "signIn" | "signUp";

/** localStorage key remembering the address awaiting its emailed link. */
const PENDING_EMAIL_KEY = "archive.firebase.pending-link";

/** localStorage key remembering which flow requested that link. */
const PENDING_MODE_KEY = "archive.firebase.pending-mode";

export function rememberPendingEmail(
  email: string,
  mode: AuthMode = "signIn",
): void {
  try {
    localStorage.setItem(PENDING_EMAIL_KEY, email.trim().toLowerCase());
    localStorage.setItem(PENDING_MODE_KEY, mode);
  } catch {
    /* private mode — the visitor can retype the address */
  }
}

export function readPendingEmail(): string {
  try {
    return localStorage.getItem(PENDING_EMAIL_KEY) ?? "";
  } catch {
    return "";
  }
}

/** Which flow asked for the pending link, or null when nothing is pending. */
export function readPendingMode(): AuthMode | null {
  try {
    const raw = localStorage.getItem(PENDING_MODE_KEY);
    if (raw === "signIn" || raw === "signUp") return raw;
    return null;
  } catch {
    return null;
  }
}

export function clearPendingEmail(): void {
  try {
    localStorage.removeItem(PENDING_EMAIL_KEY);
    localStorage.removeItem(PENDING_MODE_KEY);
  } catch {
    /* ignore */
  }
}

/**
 * Where Firebase returns after the link is opened.
 *
 * `handleCodeInApp` keeps the whole flow inside this app: Firebase appends its
 * one-time `oobCode` to this URL instead of showing its hosted interstitial.
 */
function actionCodeSettings(mode: AuthMode): {
  url: string;
  handleCodeInApp: boolean;
} {
  return {
    url: `${window.location.origin}/auth?link=1&mode=${mode}`,
    handleCodeInApp: true,
  };
}

/** True when the current URL is a Firebase sign-in link. */
export function isLoginLink(href: string): boolean {
  try {
    return isSignInWithEmailLink(firebaseAuth, href);
  } catch {
    return false;
  }
}

/**
 * Ask Firebase to mail an email link for the chosen flow.
 *
 * The link itself is identical for sign-in and account creation (Firebase owns
 * one credential), but the flow is recorded both locally and in the link's
 * `mode` parameter so opening the link returns to the same flow and the auth
 * screen never has to guess which button the visitor pressed.
 */
export async function sendLoginLink(
  email: string,
  mode: AuthMode = "signIn",
): Promise<string> {
  const address = email.trim().toLowerCase();
  if (!address) throw new Error("Enter your email address first.");
  rememberPendingEmail(address, mode);
  try {
    await sendSignInLinkToEmail(
      firebaseAuth,
      address,
      actionCodeSettings(mode),
    );
  } catch (err) {
    const code = (err as { code?: string } | null)?.code ?? "";
    // A continue URL is only accepted for origins Firebase authorizes. Retrying
    // without one still signs the visitor in; Firebase's own page confirms it.
    if (/unauthorized-continue-uri|invalid-continue-uri/i.test(code)) {
      await sendSignInLinkToEmail(firebaseAuth, address, {
        url: `${window.location.origin}/auth?mode=${mode}`,
        handleCodeInApp: false,
      });
      return address;
    }
    throw err;
  }
  return address;
}

/** Complete the sign-in with the link that was just opened. */
export async function completeLoginLink(
  email: string,
  href: string,
): Promise<User> {
  const address = email.trim().toLowerCase();
  if (!address) throw new Error("Enter the email address the link was sent to.");
  const credential = await signInWithEmailLink(firebaseAuth, address, href);
  clearPendingEmail();
  return credential.user;
}

/** Re-send to the address already waiting, in the same flow. */
export async function resendLoginLink(): Promise<string> {
  const address = readPendingEmail();
  if (!address) throw new Error("Enter your email address again to resend.");
  return await sendLoginLink(address, readPendingMode() ?? "signIn");
}

/** Fresh ID token for the Convex session exchange. */
export async function currentIdToken(forceRefresh = true): Promise<string | null> {
  const user = firebaseAuth.currentUser;
  if (!user) return null;
  await user.reload();
  return user.getIdToken(forceRefresh);
}

/** Clear the Firebase session (local persistence included). */
export async function signOutFirebase(): Promise<void> {
  try {
    if (firebaseAuth.currentUser) await signOut(firebaseAuth);
  } catch {
    /* an already-signed-out client is not an error */
  }
}

/** Human sentences for the Firebase error codes this flow can hit. */
export function firebaseErrorMessage(err: unknown): string {
  const code = (err as { code?: string } | null)?.code ?? "";
  switch (code) {
    case "auth/invalid-email":
      return "That email address is not valid.";
    case "auth/missing-email":
      return "Enter your email address first.";
    case "auth/expired-action-code":
      return "That sign-in link has expired. Send yourself a fresh one.";
    case "auth/invalid-action-code":
      return "That sign-in link is no longer valid — it may have been used already. Request a new one.";
    case "auth/invalid-credential":
      return "That sign-in link does not match this address. Open the newest link and try again.";
    case "auth/too-many-requests":
      return "Too many attempts. Please wait a moment and try again.";
    case "auth/network-request-failed":
      return "Network error. Check your connection and try again.";
    case "auth/operation-not-allowed":
      return "Email link sign-in is disabled for this Firebase project. Enable it under Authentication → Sign-in method.";
    case "auth/unauthorized-continue-uri":
      return "This domain is not authorized in Firebase. Add it under Authentication → Settings → Authorized domains.";
    default:
      return err instanceof Error && err.message
        ? err.message
        : "Something went wrong. Try again.";
  }
}
