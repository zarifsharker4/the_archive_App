import {
  applyActionCode,
  createUserWithEmailAndPassword,
  sendEmailVerification,
  sendPasswordResetEmail,
  signInWithEmailAndPassword,
  signOut,
  type User,
} from "firebase/auth";
import { firebaseAuth } from "./firebase";

/**
 * Firebase Email & Password helpers.
 *
 * Every sign-up sends Firebase's own verification link. Nothing in the app can
 * exchange the account for a Convex session until Firebase reports
 * `emailVerified` (the backend re-checks the ID token claim), so an unverified
 * address can never open the Archive.
 */

/** localStorage key remembering the address awaiting verification. */
const PENDING_EMAIL_KEY = "archive.firebase.pending-verification";

export function rememberPendingEmail(email: string): void {
  try {
    localStorage.setItem(PENDING_EMAIL_KEY, email.trim().toLowerCase());
  } catch {
    /* private mode — the in-memory step still works */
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
 * Where Firebase sends the reader after the link is confirmed: back into the
 * app's sign-in screen with a success flag. If the deployment origin is not an
 * authorized Firebase domain, sending with a continue URL is rejected; the
 * caller retries without it, because verification itself still works and the
 * Firebase-hosted page confirms the address.
 */
export function verificationSettings(): { url: string; handleCodeInApp: boolean } {
  return {
    url: `${window.location.origin}/auth?verified=1`,
    handleCodeInApp: false,
  };
}

export class EmailNotVerifiedError extends Error {
  readonly email: string;
  constructor(email: string) {
    super("Verify your email address to activate this account.");
    this.name = "EmailNotVerifiedError";
    this.email = email;
  }
}

/** Create the Firebase account and send the verification link. */
export async function registerWithEmail(
  email: string,
  password: string,
): Promise<User> {
  const credential = await createUserWithEmailAndPassword(
    firebaseAuth,
    email.trim().toLowerCase(),
    password,
  );
  await sendVerificationLink(credential.user);
  return credential.user;
}

/** Sign in, refusing unverified accounts before any Archive session exists. */
export async function signInWithEmail(
  email: string,
  password: string,
): Promise<User> {
  const credential = await signInWithEmailAndPassword(
    firebaseAuth,
    email.trim().toLowerCase(),
    password,
  );
  const user = credential.user;
  await user.reload();
  if (!user.emailVerified) {
    // Keep the Firebase session (it is needed to resend the link), but make it
    // impossible for the caller to treat this as a completed sign-in.
    throw new EmailNotVerifiedError(user.email ?? email.trim().toLowerCase());
  }
  return firebaseAuth.currentUser ?? user;
}

/**
 * Send (or resend) the verification link.
 *
 * A continue URL is only accepted for origins Firebase lists as authorized;
 * a preview/alternate host therefore falls back to the plain project link.
 */
export async function sendVerificationLink(user: User): Promise<void> {
  if (user.emailVerified) return;
  if (!user.email) throw new Error("That account has no email address.");
  rememberPendingEmail(user.email);
  try {
    await sendEmailVerification(user, verificationSettings());
  } catch (err) {
    const code = (err as { code?: string } | null)?.code ?? "";
    if (/unauthorized-continue-uri/i.test(code) || /invalid-continue-uri/i.test(code)) {
      await sendEmailVerification(user);
      return;
    }
    throw err;
  }
}

/** Resend the link for whoever is currently signed in to Firebase. */
export async function resendVerificationForCurrentUser(): Promise<string> {
  const user = firebaseAuth.currentUser;
  if (!user) throw new Error("Sign in with your email and password to resend the link.");
  await user.reload();
  if (user.emailVerified) {
    clearPendingEmail();
    return "already-verified";
  }
  await sendVerificationLink(user);
  return user.email ?? "";
}

/** Re-read the account so a confirmed link is visible immediately. */
export async function refreshVerificationState(): Promise<User | null> {
  const user = firebaseAuth.currentUser;
  if (!user) return null;
  await user.reload();
  if (user.emailVerified) clearPendingEmail();
  return firebaseAuth.currentUser ?? user;
}

/** Fresh ID token for the Convex session exchange. */
export async function currentIdToken(forceRefresh = true): Promise<string | null> {
  const user = firebaseAuth.currentUser;
  if (!user) return null;
  await user.reload();
  if (!user.emailVerified) return null;
  return user.getIdToken(forceRefresh);
}

/** Handles an `oobCode` verification link opened directly in the app. */
export async function confirmEmailCode(oobCode: string): Promise<void> {
  await applyActionCode(firebaseAuth, oobCode);
  clearPendingEmail();
}

export async function sendPasswordReset(email: string): Promise<void> {
  await sendPasswordResetEmail(firebaseAuth, email.trim().toLowerCase());
}

/** Clear the Firebase session (local persistence included). */
export async function signOutFirebase(): Promise<void> {
  try {
    if (firebaseAuth.currentUser) await signOut(firebaseAuth);
  } catch {
    /* an already-signed-out client is not an error */
  }
}

/** Human sentences for the Firebase error codes the forms can hit. */
export function firebaseErrorMessage(err: unknown): string {
  const code = (err as { code?: string } | null)?.code ?? "";
  switch (code) {
    case "auth/invalid-email":
      return "That email address is not valid.";
    case "auth/missing-password":
      return "Enter your password.";
    case "auth/weak-password":
      return "Use at least 6 characters for your password.";
    case "auth/email-already-in-use":
      return "An account already uses that email. Sign in instead.";
    case "auth/invalid-credential":
    case "auth/wrong-password":
    case "auth/user-not-found":
      return "That email and password do not match an account.";
    case "auth/too-many-requests":
      return "Too many attempts. Please wait a moment and try again.";
    case "auth/network-request-failed":
      return "Network error. Check your connection and try again.";
    case "auth/operation-not-allowed":
      return "Email/password sign-in is disabled for this Firebase project. Enable it in the Firebase console (Authentication → Sign-in method).";
    default:
      if (/unauthorized-continue-uri|invalid-continue-uri/i.test(code)) {
        return "This domain is not authorized in Firebase. Add it under Authentication → Settings → Authorized domains.";
      }
      return err instanceof Error && err.message
        ? err.message
        : "Something went wrong. Try again.";
  }
}
