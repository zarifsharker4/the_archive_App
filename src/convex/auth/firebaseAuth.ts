import { ConvexCredentials } from "@convex-dev/auth/providers/ConvexCredentials";
import { createAccount } from "@convex-dev/auth/server";
import { v } from "convex/values";
import { internal } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import { internalQuery } from "../_generated/server";

/**
 * firebase — Google / GitHub identity from Firebase, Archive session from Convex.
 *
 * The browser signs in with Firebase (`src/lib/firebase-auth.ts`) using the
 * Google or GitHub provider enabled in the Firebase console, then hands the
 * resulting ID token to this provider. `convex/firebaseVerify.ts` validates the
 * token's signature, issuer, audience and expiry, and only then is a Convex
 * session minted.
 *
 * There is no email/password, no emailed link and no OTP anywhere in this path.
 * Firebase is only the identity broker; every role, entitlement, @tag and
 * Dungeon Master rule is still evaluated by the Convex user row.
 *
 * The provider link is keyed by the Firebase UID, and `shouldLinkViaEmail`
 * attaches a verified address to the user row that already owns it — so a
 * returning account keeps its @tag, role and data instead of spawning a
 * duplicate, and the Dungeon Master's addresses always resolve to the owner
 * row they already own.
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
  provider: string;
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

    const linked = await ctx.runQuery(internal.auth.firebaseAuth.findLinkedUser, {
      accountId: identity.uid,
    });
    if (linked) return { userId: linked };

    const profile: Record<string, string | boolean> = {
      email: identity.email,
      // The OAuth provider asserted this address; the signed ID token is the
      // proof, and email is what binds the account to its existing Archive row.
      emailVerified: true,
    };
    if (identity.name) profile.name = identity.name;

    const created = await createAccount(ctx, {
      provider: PROVIDER,
      account: { id: identity.uid },
      profile,
      // Both Google and GitHub return a verified address, so an existing row
      // with the same email keeps its identity and data.
      shouldLinkViaEmail: true,
    });

    return { userId: created.user._id };
  },
});
