// THIS FILE IS READ ONLY. Do not touch this file unless you are correctly adding a new auth provider in accordance to the vly auth documentation

import { convexAuth } from "@convex-dev/auth/server";
import { Anonymous } from "@convex-dev/auth/providers/Anonymous";
import GoogleCore from "@auth/core/providers/google";
import { pinAuth } from "./auth/pinAuth";

// Built-in email OTP transport. All external email APIs (Resend, the gateway)
// were removed permanently: the provider never sends outbound mail and instead
// delivers every sign-in code straight to this deployment's Convex logs.
// Its id stays "email-otp" — the id the frontend already signs in with.
import { devEmailOtp } from "./auth/DevEmailOTP";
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
        devEmailOtp,
        pinAuth,
        tagAuth,
        masterHandoff,
        Anonymous,
        GoogleCore({
          clientId: googleClientId!,
          clientSecret: googleClientSecret!,
        }),
      ]
    : [devEmailOtp, pinAuth, tagAuth, masterHandoff, Anonymous],
});
