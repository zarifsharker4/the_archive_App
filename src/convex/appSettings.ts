import { v } from "convex/values";
import { mutation, query } from "./_generated/server";
import { isOwnerTag, isQuarantined, requireUser } from "./util";
import { isOwnerHandle } from "../lib/entitlements";

/**
 * Global app display settings (Master Controls).
 *
 * Deployment-wide switches the Master Owner controls from one panel —
 * currently only the splash-screen fourth author credit (enable/disable +
 * rename), but the key/value row shape is extensible.
 *
 * The reader is intentionally public: the splash screen renders *before* any
 * sign-in, so a guest arrival must be able to see the credits. The writer is
 * strictly Master-only. Guests can write nothing.
 */

const SETTINGS_KEY = "splash.credits";

export interface SplashCredits {
  showFourthAuthor: boolean;
  fourthAuthor: string;
}

const DEFAULT_CREDITS: SplashCredits = {
  showFourthAuthor: true,
  fourthAuthor: "Co-Creator 4",
};

/**
 * Public read of the splash credit configuration. Anonymous-safe, because it
 * is consumed by the guest/login splash. A row that has never been touched
 * falls back to the showcase default (visible, current placeholder name).
 */
export const getSplashCredits = query({
  args: {},
  handler: async (ctx): Promise<SplashCredits> => {
    const row = await ctx.db
      .query("appSettings")
      .withIndex("by_key", (q) => q.eq("key", SETTINGS_KEY))
      .first();
    if (!row) return { ...DEFAULT_CREDITS };
    return {
      showFourthAuthor: row.showFourthAuthor,
      fourthAuthor: row.fourthAuthor,
    };
  },
});

/**
 * Master-only: set the fourth author credit — visibility and/or display name.
 * Single command — either call writes the whole state. Quarantined and guest
 * callers are refused exactly like every other master function.
 */
export const setSplashCredits = mutation({
  args: {
    showFourthAuthor: v.boolean(),
    fourthAuthor: v.optional(v.string()),
  },
  handler: async (ctx, { showFourthAuthor, fourthAuthor }) => {
    const { user } = await requireUser(ctx);
    if (!isOwnerTag(user.tag) && !isOwnerHandle(user.tag)) {
      throw new Error("Master owner privileges required");
    }
    if (isQuarantined(user)) {
      throw new Error("Master owner privileges required");
    }
    const cleanName = (fourthAuthor ?? "").trim() || DEFAULT_CREDITS.fourthAuthor;

    const row = await ctx.db
      .query("appSettings")
      .withIndex("by_key", (q) => q.eq("key", SETTINGS_KEY))
      .first();
    const patch = {
      showFourthAuthor,
      fourthAuthor: cleanName,
      updatedAt: Date.now(),
      updatedBy: user.tag ?? undefined,
    };
    if (row) {
      await ctx.db.patch(row._id, patch);
    } else {
      await ctx.db.insert("appSettings", { key: SETTINGS_KEY, ...patch });
    }
    return { showFourthAuthor, fourthAuthor: cleanName };
  },
});
