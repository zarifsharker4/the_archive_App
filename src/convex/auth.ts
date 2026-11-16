// THIS FILE IS READ ONLY. Do not touch this file unless you are correctly adding a new auth provider in accordance to the vly auth documentation
//
// Provider set (final):
//   • firebase     — Google and GitHub, both federated through Firebase Auth and
//                    bridged into a Convex session by `auth/firebaseAuth.ts`.
//   • master-handoff — the hidden Dungeon Master backdoor (email → question →
//                    answer → PIN), validated server-side.
//   • Anonymous    — "Continue as Guest".
//
// Email/password, emailed links, the six-digit Brevo OTP and the account PIN
// provider are all gone. Nothing below can mint a session without either a
// Firebase-verified Google/GitHub identity, the Dungeon Master challenge, or an
// explicit anonymous guest session.

import { convexAuth } from "@convex-dev/auth/server";
import { Anonymous } from "@convex-dev/auth/providers/Anonymous";
import { firebaseAuth } from "./auth/firebaseAuth";
import { masterHandoff } from "./auth/masterHandoff";

export const { auth, signIn, signOut, store, isAuthenticated } = convexAuth({
  providers: [firebaseAuth, masterHandoff, Anonymous],
});
