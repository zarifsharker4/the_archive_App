import { initializeApp } from "firebase/app";
import { getAnalytics, isSupported, type Analytics } from "firebase/analytics";

/**
 * Firebase — analytics only.
 *
 * Firebase is no longer part of authentication at all: sign-in is a 6-digit
 * code mailed through Brevo (`convex/brevo.ts`) and verified by the `email-otp`
 * Convex Auth provider. This module keeps the Analytics measurement stream and
 * nothing else; there is no auth handle, no ID token and no email link here.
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
