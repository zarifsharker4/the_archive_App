import { initializeApp } from "firebase/app";
import { getAnalytics, isSupported, type Analytics } from "firebase/analytics";
import { getAuth, type Auth } from "firebase/auth";

/**
 * Firebase — the app's identity and analytics layer.
 *
 * Sign-in / sign-up is Firebase Email & Password with Firebase's own
 * verification-link mail (see `src/pages/Auth.tsx` and `src/lib/firebase-auth.ts`).
 * Storage and records stay on Convex; the Firebase ID token is exchanged for a
 * Convex session by the `firebase` auth provider (`src/convex/auth/firebaseAuth.ts`),
 * so every existing role and Dungeon Master rule is evaluated exactly as before.
 */

/** Your web app's Firebase configuration. */
const firebaseConfig = {
  apiKey: "AIzaSyCvmSP7sQ1dB9Oud_rz11x9N08BsiuF2CQ",
  authDomain: "thearchiveapp-vercel-app.firebaseapp.com",
  projectId: "thearchiveapp-vercel-app",
  storageBucket: "thearchiveapp-vercel-app.firebasestorage.app",
  messagingSenderId: "884247613332",
  appId: "1:884247613332:web:fcc435c7ee35ef7163c981",
  measurementId: "G-HKZLFTTWCR",
};

/** Initialize Firebase. */
export const firebaseApp = initializeApp(firebaseConfig);

/**
 * Email/password authentication handle.
 *
 * The default browser persistence (local IndexedDB) is what makes a verified
 * account stay signed in across reloads and device restarts; verification
 * itself is recorded server-side by Firebase, so the link activates the account
 * on every device that signs in with it.
 */
export const firebaseAuth: Auth = getAuth(firebaseApp);

/** Firebase project id — mirrored by `convex/firebaseVerify.ts`. */
export const FIREBASE_PROJECT_ID = firebaseConfig.projectId;

let analytics: Analytics | null = null;
let analyticsStarted = false;

/**
 * Analytics, initialised once on the client.
 *
 * `getAnalytics` throws in environments without the browser APIs it needs
 * (some WebViews, private modes, SSR), and analytics must never be the reason
 * the app fails to boot — so it is feature-checked first and failures are
 * swallowed. The measurement id above is the one from the project config.
 */
export async function initFirebaseAnalytics(): Promise<Analytics | null> {
  if (analyticsStarted) return analytics;
  analyticsStarted = true;
  if (typeof window === "undefined") return null;
  try {
    if (!(await isSupported())) return null;
    analytics = getAnalytics(firebaseApp);
    return analytics;
  } catch {
    return null;
  }
}

export function getFirebaseAnalytics(): Analytics | null {
  return analytics;
}
