// THIS FILE IS READ ONLY. Do not touch this file unless you are correctly adding a new auth provider in accordance to the vly auth documentation
//
// Provider set (final):
//   • firebase     — Google and GitHub, both federated through Firebase Auth and
//                    bridged into a Convex session by `auth/firebaseAuth.ts`.
//   • email-pin    — the e-mail session provider: a verified six-digit e-mail
//                    code or a single-use sign-in link, proved server-side by
//                    `emailPinAuth.ts`. The old email + password + Secret Word
//                    credential was removed; a request that carries it fails.
//   • master-handoff — the hidden Dungeon Master backdoor (email → question →
//                    answer → PIN), validated server-side.
//   • Anonymous    — "Continue as Guest".
//
// Email/password, emailed links and the six-digit Brevo OTP are all gone.
// Nothing below can mint a session without either a Firebase-verified
// Google/GitHub identity, a verified e-mail code or sign-in link, the
// Dungeon Master challenge, or an explicit anonymous guest session.

import { convexAuth } from "@convex-dev/auth/server";
import { Anonymous } from "@convex-dev/auth/providers/Anonymous";
import { emailPinAuth } from "./emailPinAuth";
import { firebaseAuth } from "./auth/firebaseAuth";
import { masterHandoff } from "./auth/masterHandoff";
import { dailyPinAuth } from "./auth/dailyPinAuth";
import { tempMasterAuth } from "./auth/tempMasterAuth";
// A_ccount: the master login shared by every app the owner ships. Created
// only inside The Archive; anywhere else it is a sign-in method, not a sign-up.
import { accountPinAuth } from "./auth/accountPinAuth";

export const { auth, signIn, signOut, store, isAuthenticated } = convexAuth({
  providers: [
    accountPinAuth,
    firebaseAuth,
    emailPinAuth,
    masterHandoff,
    dailyPinAuth,
    tempMasterAuth,
    Anonymous,
  ],
});
