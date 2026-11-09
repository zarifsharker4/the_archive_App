import { ConvexCredentials } from "@convex-dev/auth/providers/ConvexCredentials";
import { createAccount, retrieveAccount } from "@convex-dev/auth/server";
import { internal } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import { sendAuthCode } from "./emailOtp";
import { cleanAuthError } from "./cleanError";

/**
 * tag-auth — sign in with the account's @tag plus one proof.
 *
 * The second half of the tag-first flow: the screen asks for the @tag, then
 * lets the owner of that tag prove themselves with either a one-time code
 * emailed to the address on file or the account's own 4-digit PIN. Both end in
 * a normal Convex Auth session for the same user row.
 *
 * This file is deliberately a *thin adapter*. Every decision — does the tag
 * exist, does the code or PIN match, is this the Dungeon Master recovery path,
 * when is a code burned — lives in `convex/authTag.ts`, a normal Convex module
 * with a testable surface, reached here through `internal`. Provider modules
 * sit inside the `convexAuth()` config graph, so keeping them free of
 * application logic (and of imports that could cycle back through
 * `_generated/api`) is what stops the circular type inference that the
 * `pin-auth` provider has to work around.
 *
 * Identity safety:
 *  - The provider account id is the target user's own `_id`, so a `tag-auth`
 *    account is a permanent pointer at that user and can never be re-pointed
 *    by a later sign-in.
 *  - `retrieveAccount` runs first, so an existing link is reused and
 *    `createAccount` only ever runs once per account.
 *  - `shouldLinkViaEmail` is safe here because the email is one that was just
 *    proven: either the code was delivered to it and returned, or the account
 *    already had it on file. `authTag.authenticate` refuses accounts without
 *    an email precisely so this stays true.
 *  - Returning `null` when a code was mailed is the documented "flow started,
 *    no session yet" result: the client's `signIn()` resolves with
 *    `{ signingIn: false }` and the screen moves on to the code step.
 */
export const tagAuth = ConvexCredentials({
  id: "tag-auth",
  authorize: async (credentials, ctx): Promise<{ userId: Id<"users"> } | null> => {
    const tag = String(credentials.tag ?? "").trim();
    if (!tag) throw new Error("Enter your @tag first.");

    const pin =
      typeof credentials.pin === "string" ? credentials.pin.trim() : undefined;
    const code =
      typeof credentials.code === "string" ? credentials.code.trim() : undefined;
    // "Create Account" reuses this provider with an email and an explicit
    // register intent; a normal sign-in sends neither.
    const email =
      typeof credentials.email === "string" ? credentials.email.trim() : undefined;
    const intent =
      credentials.intent === "register" ? ("register" as const) : undefined;

    let result:
      | { kind: "signed_in"; identity: import("../authTag").TagIdentity }
      | { kind: "code_sent"; email: string; code: string };
    try {
      result = await ctx.runMutation(internal.authTag.authenticate, {
        tag,
        pin,
        code,
        email,
        intent,
      });
    } catch (err) {
      throw cleanAuthError(err, "Sign-in validation failed.");
    }

    if (result.kind === "code_sent") {
      // Mail the one-time code, then stop: no session exists until the caller
      // comes back with it. If delivery fails, drop the pending code so the
      // cooldown cannot block a retry and no undelivered credential survives;
      // the transport has already logged the provider detail.
      try {
        await sendAuthCode(result.email, result.code);
      } catch (error) {
        try {
          await ctx.runMutation(internal.authTag.clearLoginCode, {
            tag,
            email: result.email,
          });
        } catch {
          /* the send failure is the error worth reporting */
        }
        throw error;
      }
      return null;
    }

    const { identity } = result as Extract<typeof result, { kind: "signed_in" }>;
    const accountId = String(identity.userId);

    let existing;
    try {
      existing = await retrieveAccount(ctx, {
        provider: "tag-auth",
        account: { id: accountId },
      });
    } catch (err) {
      throw cleanAuthError(err, "Could not finish signing in.");
    }
    if (existing) return { userId: existing.user._id };

    const profile: Record<string, string> = {};
    if (identity.email) profile.email = identity.email;
    if (identity.name) profile.name = identity.name;
    if (identity.image) profile.image = identity.image;

    let created;
    try {
      created = await createAccount(ctx, {
        provider: "tag-auth",
        account: { id: accountId },
        profile,
        shouldLinkViaEmail: true,
      });
    } catch (err) {
      throw cleanAuthError(err, "Could not finish signing in.");
    }

    return { userId: created.user._id };
  },
});
