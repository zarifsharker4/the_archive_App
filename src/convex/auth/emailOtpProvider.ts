import { ConvexCredentials } from "@convex-dev/auth/providers/ConvexCredentials";
import { createAccount } from "@convex-dev/auth/server";
import { v } from "convex/values";
import { internal } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import { internalQuery } from "../_generated/server";
import { normalizeOtpEmail, type ConsumeCodeResult } from "../emailOtp";

/**
 * email-otp — Brevo mails six digits, Convex mints the session.
 *
 * The credential is the code itself (`convex/emailOtp.ts` stores only its
 * salted hash, expires it in 10 minutes and retires it after five wrong
 * guesses). Nothing here trusts the client: `authorize` re-verifies the code
 * server-side and only then resolves or creates the account.
 *
 * Why this shape:
 *   - every Convex query/mutation keeps resolving identity through
 *     `getAuthUserId`, so roles, entitlements, Dungeon Master privileges, tag
 *     ownership, drops, DMs and settings behave exactly as before;
 *   - the provider account id is the normalised email, and
 *     `shouldLinkViaEmail` attaches a proven address to the user row that
 *     already owns it — so a returning account keeps its @tag, role and data
 *     instead of spawning a duplicate;
 *   - a verified code marks the address verified on the profile, which is what
 *     `isVerifiedMember` and the Dungeon Master promotion read.
 */

const PROVIDER = "email-otp";

/** Existing provider link for an address, if this account has signed in before. */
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

export const emailOtp = ConvexCredentials({
  id: PROVIDER,
  authorize: async (credentials, ctx): Promise<{ userId: Id<"users"> } | null> => {
    const email = normalizeOtpEmail(credentials.email);
    const code = String(credentials.code ?? "");
    if (!email) throw new Error("Enter the email address the code was sent to.");

    // Returns a readable verdict for a wrong, expired, reused or over-guessed
    // code, and marks the stored code spent on success. The failure is raised
    // HERE, outside the mutation: Convex rolls back a mutation that throws, so
    // throwing inside `consumeCode` discarded the attempt counter and the
    // `consumedAt` retirement it had just written.
    const verified = (await ctx.runMutation(internal.emailOtp.consumeCode, {
      email,
      code,
    })) as ConsumeCodeResult;
    if (!verified.ok) throw new Error(verified.message);

    const accountId = verified.email;

    const linked = await ctx.runQuery(
      internal.auth.emailOtpProvider.findLinkedUser,
      { accountId },
    );
    if (linked) return { userId: linked };

    const profile: Record<string, string | boolean> = {
      email: accountId,
      emailVerified: true,
    };

    const created = await createAccount(ctx, {
      provider: PROVIDER,
      account: { id: accountId },
      profile,
      // The code proved this address, so an existing row with the same email
      // (including the Dungeon Master) keeps its identity and data.
      shouldLinkViaEmail: true,
    });

    return { userId: created.user._id };
  },
});
