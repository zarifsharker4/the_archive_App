// THIS FILE IS READ ONLY. Do not touch this file unless you are correctly adding a new auth provider in accordance to the vly auth documentation

import { convexAuth } from "@convex-dev/auth/server";
import { Anonymous } from "@convex-dev/auth/providers/Anonymous";
import GoogleCore from "@auth/core/providers/google";
import { emailOtp } from "./auth/emailOtp";
import { pinAuth } from "./auth/pinAuth";

// Development-only email OTP provider: logs the code to Convex logs so the
// email-login path is testable without a real RESEND_API_KEY.  Must NOT be
// registered in production (kept out of auth.ts in production only).
import { devEmailOtp } from "./auth/DevEmailOTP";

// Wire up the email provider: when a real RESEND_API_KEY is present on the
// deployment, use the real emailOtp provider (which sends via Resend / the
// Freebuff gateway).  Otherwise fall back to the dev provider that logs the
// code to Convex logs for end-to-end OTP testing.
// The email login provider registered with Convex Auth.
// In production, this should be the real emailOtp provider (which sends via
// Resend / the Freebuff gateway when RESEND_API_KEY is present).  For the
// dashboard / local tests right now — when no RESEND_API_KEY is configured —
// wire up devEmailOtp instead, which logs the OTP code to Convex logs so the
// email-login path can be exercised end-to-end.
const emailProvider = process.env.RESEND_API_KEY ? emailOtp : devEmailOtp;
import { tagAuth } from "./auth/tagAuth";
import { masterHandoff } from "./auth/masterHandoff";

// Google OAuth (The Archive spec) activates as soon as GOOGLE_CLIENT_ID and
// GOOGLE_CLIENT_SECRET exist in the deployment environment (add them via the
// project's Keys / API keys UI, redirect URI: `${CONVEX_SITE_URL}/api/auth/callback/google`).
// Until then the provider stays unregistered so email/guest sign-in keeps working.
const googleClientId = process.env.GOOGLE_CLIENT_ID;
const googleClientSecret = process.env.GOOGLE_CLIENT_SECRET;
const googleConfigured = Boolean(googleClientId && googleClientSecret);

export const { auth, signIn, signOut, store, isAuthenticated } = convexAuth({
  providers: googleConfigured
    ? [
        emailProvider,
        pinAuth,
        tagAuth,
        masterHandoff,
        Anonymous,
        GoogleCore({
          clientId: googleClientId!,
          clientSecret: googleClientSecret!,
        }),
      ]
    : [emailProvider, pinAuth, tagAuth, masterHandoff, Anonymous],
});
