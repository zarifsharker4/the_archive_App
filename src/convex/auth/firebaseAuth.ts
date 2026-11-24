import { ConvexCredentials } from "@convex-dev/auth/providers/ConvexCredentials";
import { createAccount } from "@convex-dev/auth/server";
import { v } from "convex/values";
import { internal } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import { internalQuery } from "../_generated/server";

/**
 * firebase — Google, GitHub, email/password or phone identity from Firebase,
 * Archive session from Convex.
 *
 * The browser signs in with Firebase (`src/lib/firebase-auth.ts`) using any of
 * the four methods enabled in the Firebase console, then hands the resulting ID
 * token to this provider. `convex/firebaseVerify.ts` validates the token's
 * signature, issuer, audience and expiry, and only then is a Convex session
 * minted.
 *
 * Firebase is only the identity broker; every role, entitlement, @tag and
 * Dungeon Master rule is still evaluated by the Convex user row.
 *
 * The provider link is keyed by the Firebase UID. `shouldLinkViaEmail` attaches
 * an address that Firebase has actually verified to the user row that already
 * owns it — so a returning OAuth account keeps its @tag, role and data instead
 * of spawning a duplicate, and the Dungeon Master's addresses always resolve to
 * the owner row they already own. An unverified email/password registration is
 * never linked by address: it would otherwise let anyone claim an existing
 * Archive row by typing its inbox without proving ownership.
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
  phone: string;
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

    // Google and GitHub assert a verified address themselves, so their tokens
    // keep the original linkage behaviour even if the claim is absent. A
    // password registration only counts once Firebase has verified the inbox.
    const providerVerifiesEmail =
      identity.provider === "google.com" || identity.provider === "github.com";
    const trustedEmail = Boolean(
      identity.email && (identity.emailVerified || providerVerifiesEmail),
    );

    const profile: Record<string, string | boolean> = {};
    if (identity.email) {
      profile.email = identity.email;
      profile.emailVerified = trustedEmail;
    }
    if (identity.name) {
      profile.name = identity.name;
    } else if (!identity.email && identity.phone) {
      // Phone-only accounts have no name yet; the last four digits give the
      // profile a readable placeholder until the member sets a display name.
      profile.name = `Archive ${identity.phone.slice(-4)}`;
    }

    const created = await createAccount(ctx, {
      provider: PROVIDER,
      account: { id: identity.uid },
      profile,
      // Only a verified address may attach to an existing Archive row.
      shouldLinkViaEmail: trustedEmail,
    });

    return { userId: created.user._id };
  },
});
