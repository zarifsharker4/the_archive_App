import {
  isSignInWithEmailLink,
  sendSignInLinkToEmail,
  signInWithEmailLink,
  signOut,
  type User,
} from "firebase/auth";
import { firebaseAuth } from "./firebase";

/**
 * Firebase native Email Link (passwordless) sign-in.
 *
 * One flow serves both account creation and sign-in: the visitor enters an
 * address, Firebase mails a single-use sign-in link, and opening that link
 * proves the inbox and creates or resumes the account. There is no password and
 * no app-issued code — Firebase owns the credential end to end.
 *
 * The address has to survive the round trip through the inbox, so it is kept in
 * localStorage until the link is opened. That is the only local state this flow
 * needs; the link itself carries the one-time credential.
 */

/** localStorage key remembering the address awaiting its sign-in link. */
const PENDING_EMAIL_KEY = "archive.firebase.pending-link";

export function rememberPendingEmail(email: string): void {
  try {
    localStorage.setItem(PENDING_EMAIL_KEY, email.trim().toLowerCase());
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

export function clearPendingEmail(): void {
  try {
    localStorage.removeItem(PENDING_EMAIL_KEY);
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
function actionCodeSettings(): { url: string; handleCodeInApp: boolean } {
  return {
    url: `${window.location.origin}/auth?link=1`,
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
 * Ask Firebase to mail a sign-in link.
 *
 * The same call creates the account when the address is new, so sign-in and
 * sign-up are literally the same button.
 */
export async function sendLoginLink(email: string): Promise<string> {
  const address = email.trim().toLowerCase();
  if (!address) throw new Error("Enter your email address first.");
  rememberPendingEmail(address);
  try {
    await sendSignInLinkToEmail(firebaseAuth, address, actionCodeSettings());
  } catch (err) {
    const code = (err as { code?: string } | null)?.code ?? "";
    // A continue URL is only accepted for origins Firebase authorizes. Retrying
    // without one still signs the visitor in; Firebase's own page confirms it.
    if (/unauthorized-continue-uri|invalid-continue-uri/i.test(code)) {
      await sendSignInLinkToEmail(firebaseAuth, address, {
        url: `${window.location.origin}/auth`,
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

/** Re-send to the address already waiting, without retyping it. */
export async function resendLoginLink(): Promise<string> {
  const address = readPendingEmail();
  if (!address) throw new Error("Enter your email address again to resend.");
  return await sendLoginLink(address);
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
