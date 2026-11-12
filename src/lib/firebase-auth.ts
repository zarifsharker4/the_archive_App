import { signOut } from "firebase/auth";
import { firebaseAuth } from "./firebase";

/**
 * Firebase session cleanup — the only Firebase client call the app still makes.
 *
 * Sign-in is a six-digit code mailed to the address and verified by the app's
 * `email-otp` provider (`src/pages/Auth.tsx` → `convex/auth/DevEmailOTP.ts`).
 * Firebase has no first-class email *code* primitive (its email provider only
 * sends sign-in links), so this app issues and verifies the code itself while
 * Firebase stays the configured identity project for accounts that already
 * exist there.
 *
 * Passwords and verification links are gone from the product: there is no
 * password field, no password reset, and no link to open. This module keeps
 * exactly one responsibility — clearing a Firebase session so an account signed
 * in before this flow existed cannot silently re-authenticate itself.
 */
export async function signOutFirebase(): Promise<void> {
  try {
    if (firebaseAuth.currentUser) await signOut(firebaseAuth);
  } catch {
    /* an already-signed-out client is not an error */
  }
}
