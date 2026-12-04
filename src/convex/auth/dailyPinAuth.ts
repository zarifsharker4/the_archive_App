import { ConvexCredentials } from "@convex-dev/auth/providers/ConvexCredentials";
import { internal } from "../_generated/api";
import type { Id } from "../_generated/dataModel";

/**
 * dm-daily-pin — the Secret Daily PIN entry point behind `/dungeonmaster`.
 *
 * This provider carries **no authority of its own**: it hands the submitted
 * string to `dungeonMasterPin.grantDailyPinSession`, which verifies the salted
 * hash server-side and resolves the owner row. A wrong PIN, a missing PIN or a
 * cleared configuration all result in `null`, so no session is minted.
 *
 * The PIN may contain any characters (digits, punctuation, spaces, a short
 * sentence); only the ends are trimmed, matching the mutation that stored it.
 */
export const dailyPinAuth = ConvexCredentials({
  id: "dm-daily-pin",
  authorize: async (credentials, ctx): Promise<{ userId: Id<"users"> } | null> => {
    const pin = String(credentials.pin ?? "");
    if (pin.trim().length === 0) return null;

    const result = await ctx.runMutation(
      internal.dungeonMasterPin.grantDailyPinSession,
      { pin },
    );
    if (!result) return null;
    return { userId: result.userId as Id<"users"> };
  },
});
