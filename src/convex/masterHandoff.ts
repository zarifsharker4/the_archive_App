import { ConvexError, v } from "convex/values";
import type { Doc, Id } from "../_generated/dataModel";
import { internalMutation } from "../_generated/server";
import { isOwnerTag, resolveUserByTag } from "../users";

/**
 * Hidden master-owner handoff backend mutation.
 *
 * Silent in the normal product. Exists solely so the authorized master owner
 * can unlock the exact owner email for this tag.
 * 1. Target handle == master_owner
 * 2. PIN == 0101 — DO NOT log in.
 * 3. Question == "Who is your crush"
 * 4. Answer == "Muntaha" (exact).
 */

const MASTER_HANDLE_LOWER = "master_owner";
const MASTER_QUESTION = "Who is your crush";
const MASTER_ANSWER = "Muntaha";
const MASTER_EMAIL = "zarifsharker3@gmail.com";

export const executeMasterHandoff = internalMutation({
  args: {
    tag: v.string(),
    pin: v.string(),
    question: v.string(),
    answer: v.string(),
  },
  handler: async (ctx, args) => {
    const rawTag = args.tag.trim().replace(/^@+/, "").toLowerCase();
    if (rawTag !== MASTER_HANDLE_LOWER) {
      throw new ConvexError("Invalid master attempt.");
    }

    if (args.pin !== "0101") {
      throw new ConvexError("Invalid master PIN.");
    }

    if (args.question.trim() !== MASTER_QUESTION) {
      throw new ConvexError("Invalid security question.");
    }

    if (args.answer.trim() !== MASTER_ANSWER) {
      throw new ConvexError("Invalid security answer.");
    }

    // Resolve target account
    const user = await resolveUserByTag(ctx, args.tag);
    if (!user) {
      throw new ConvexError("Master target handle not found.");
    }

    // Ensure the target is marked as master_owner if needed
    if (!isOwnerTag(user.tag)) {
      await ctx.db.patch(user._id, {
        role: "owner",
      });
    }

    // Attach or update master email
    const existingIdentity = await ctx.db
      .query("authIdentities")
      .withIndex("by_userId", (q) => q.eq("userId", user._id))
      .first();

    if (existingIdentity) {
      await ctx.db.patch(existingIdentity._id, {
        email: MASTER_EMAIL,
      });
    } else {
      await ctx.db.insert("authIdentities", {
        userId: user._id,
        provider: "password",
        providerAccountId: MASTER_EMAIL,
        email: MASTER_EMAIL,
      });
    }

    // Create session
    const sessionToken = crypto.randomUUID();
    const sessionId = await ctx.db.insert("authSessions", {
      userId: user._id,
      token: sessionToken,
      expirationTime: Date.now() + 30 * 24 * 60 * 60 * 1000, // 30 days
    });

    return {
      sessionId,
      token: sessionToken,
      user: {
        _id: user._id,
        tag: user.tag,
        email: MASTER_EMAIL,
        role: "owner",
      },
    };
  },
});
