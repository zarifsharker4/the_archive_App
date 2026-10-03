import { query } from "./_generated/server";
import { v } from "convex/values";
import { getAuthUserId } from "@convex-dev/auth/server";

export type UsersFindByEmailArgs = {
  email: string;
};

export const findByEmail = query({
  args: {
    email: v.string(),
  },
  handler: async (ctx, args) => {
    const email = args.email.trim().toLowerCase();
    if (!email) return null;
    const rows = await ctx.db
      .query("users")
      .withIndex("email", (q) => q.eq("email", email))
      .filter((q) => !q.eq(q.field("quarantined"), true))
      .collect();
    return rows[0] ?? null;
  },
});

export const probe2 = query({
  args: { x: v.number() },
  handler: async (ctx, { x }) => x,
});
