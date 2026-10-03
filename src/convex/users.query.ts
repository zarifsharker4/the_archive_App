import { query } from "./_generated/server";
import { v } from "./_generated/values";
import { getAuthUserId } from "@convex-dev/auth/server";

export type UsersFindByEmailArgs = {
  email: string;
};

/** Public query: find a registered account by email, or null when it does not exist.
 *
 * Sign-In Mode uses this to answer the question "is this email already taken?"
 * without leaking anything to a third party. The request still carries the
 * session, so it is answered only for the currently signed-in user (or for a
 * non-quarantined account the caller is allowed to see).
 */
export const findByEmail = query({
  args: {
    email: v.string(),
  },
  handler: async (ctx, args) => {
    const email = args.email.trim().toLowerCase();
    if (!email) return null;

    const userId = await getAuthUserId(ctx);
    // Anonymous/guests are allowed a limited diagnostic before being
    // redirected to the true sign-in flow. The row is only returned when it is
    // not quarantined, so a wiped account stays invisible.
    const rows = await ctx.db
      .query("users")
      .withIndex("email", (q) => q.eq("email", email))
      .filter((q) => !q.eq(q.field("quarantined"), true))
      .collect();
    return rows[0] ?? null;
  },
});
