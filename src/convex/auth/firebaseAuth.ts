import { ConvexCredentials } from "@convex-dev/auth/providers/ConvexCredentials";
import { createAccount } from "@convex-dev/auth/server";
import { v } from "convex/values";
import { internal } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import { internalQuery } from "../_generated/server";

/**
 * firebase — Email/Password identity from Firebase, Archive session from Convex.
 *
 * The browser signs in with Firebase (`src/lib/firebase-auth.ts`), then hands
 * the resulting ID token to this provider once Firebase reports the address as
 * verified. `convex/firebaseVerify.ts` validates the token's signature, issuer,
 * audience and expiry, and only then is a Convex session minted.
 *
 * Why a bridge instead of replacing the backend:
 *   - every Convex query/mutation keeps resolving the session through
 *     `getAuthUserId`, so roles, entitlements, Dungeon Master privileges, tag
 *     ownership, drops, forums, DMs and settings behave exactly as before;
 *   - the provider link is keyed by the Firebase UID, and `shouldLinkViaEmail`
 *     attaches a verified address to the user row that already owns it — so a
 *     returning account keeps its @tag, role and data instead of spawning a
 *     duplicate.
 */

const PROVIDER = "firebase";

/** Existing provider link for a Firebase UID, if this account has signed in before. */
export const findLinkedUser = internalQuery({
  args: { accountId: v.string() },
  handler: async (ctx, { accountId }): Promise<Id<"users"> | null> => {
    const account = await ctx.db
      .query("authAccounts")
      .withIndex("providerAndAccountId", (q) =>
        q.eq("provider", PROVIDER).eq("providerAccountId", accountId),
      )
      .unique();
    return account?.userId ?? null;
  },
});

type FirebaseIdentity = {
  uid: string;
  email: string;
  emailVerified: boolean;
  name: string;
};

export const firebaseAuth = ConvexCredentials({
  id: PROVIDER,
  authorize: async (credentials, ctx): Promise<{ userId: Id<"users"> } | null> => {
    const idToken = String(credentials.idToken ?? "").trim();
    if (!idToken) throw new Error("Missing Firebase session. Sign in again.");

    const identity = (await ctx.runAction(
      internal.firebaseVerify.verifyIdToken,
      { idToken },
    )) as FirebaseIdentity;

    // Belt and braces: the verifier already reads the claim, and the client
    // refuses to bridge before verifying — an unverified address never opens
    // the Archive.
    if (!identity.emailVerified) {
      throw new Error("Verify your email address before signing in.");
    }

    const linked = await ctx.runQuery(internal.auth.firebaseAuth.findLinkedUser, {
      accountId: identity.uid,
    });
    if (linked) return { userId: linked };

    const profile: Record<string, string | boolean> = {
      email: identity.email,
      emailVerified: true,
    };
    if (identity.name) profile.name = identity.name;

    const created = await createAccount(ctx, {
      provider: PROVIDER,
      account: { id: identity.uid },
      profile,
      // The Firebase token proved this address, so an existing row with the
      // same email (including the Dungeon Master) keeps its identity and data.
      shouldLinkViaEmail: true,
    });

    return { userId: created.user._id };
  },
});
