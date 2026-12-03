import { v } from "convex/values";
import { mutation, query } from "./_generated/server";
import { isOwnerTag, isQuarantined, requireUser } from "./util";
import { isOwnerHandle } from "../lib/entitlements";

/**
 * Global app display settings (Master Controls).
 *
 * Deployment-wide switches the Dungeon Master controls from one panel —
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
      throw new Error("Dungeon Master privileges required");
    }
    if (isQuarantined(user)) {
      throw new Error("Dungeon Master privileges required");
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

/* ── Footer credits ──────────────────────────────────────────────────────
 * The four author names printed at the bottom of the landing page. The Master
 * Owner edits all four from Master Controls and the public reader renders them
 * for every visitor, so no source edit is ever needed to correct a name.
 */

const FOOTER_SETTINGS_KEY = "footer.credits";

export interface FooterCredits {
  masterAuthor: string;
  coAuthor1: string;
  coAuthor2: string;
  coAuthor3: string;
}

export const DEFAULT_FOOTER_CREDITS: FooterCredits = {
  masterAuthor: "Zarif Sarker",
  coAuthor1: "Tawhid Ahmed Doha",
  coAuthor2: "Ozayer ibne abedin",
  coAuthor3: "Co-Creator 4",
};

/** Public read — the landing footer renders before any sign-in. */
export const getFooterCredits = query({
  args: {},
  handler: async (ctx): Promise<FooterCredits> => {
    const row = await ctx.db
      .query("footerCredits")
      .withIndex("by_key", (q) => q.eq("key", FOOTER_SETTINGS_KEY))
      .first();
    if (!row) return { ...DEFAULT_FOOTER_CREDITS };
    return {
      masterAuthor: row.masterAuthor,
      coAuthor1: row.coAuthor1,
      coAuthor2: row.coAuthor2,
      coAuthor3: row.coAuthor3,
    };
  },
});

/**
 * Master-only: replace all four footer author names in one call. Empty values
 * fall back to that slot's default, so a cleared field can never render a
 * dangling label. Quarantined and guest callers are refused exactly like every
 * other master function.
 */
export const setFooterCredits = mutation({
  args: {
    masterAuthor: v.string(),
    coAuthor1: v.string(),
    coAuthor2: v.string(),
    coAuthor3: v.string(),
  },
  handler: async (ctx, names): Promise<FooterCredits> => {
    const { user } = await requireUser(ctx);
    if (!isOwnerTag(user.tag) && !isOwnerHandle(user.tag)) {
      throw new Error("Dungeon Master privileges required");
    }
    if (isQuarantined(user)) {
      throw new Error("Dungeon Master privileges required");
    }

    const clean = (value: string, fallback: string) =>
      value.trim().replace(/\s+/g, " ").slice(0, 80) || fallback;

    const next: FooterCredits = {
      masterAuthor: clean(names.masterAuthor, DEFAULT_FOOTER_CREDITS.masterAuthor),
      coAuthor1: clean(names.coAuthor1, DEFAULT_FOOTER_CREDITS.coAuthor1),
      coAuthor2: clean(names.coAuthor2, DEFAULT_FOOTER_CREDITS.coAuthor2),
      coAuthor3: clean(names.coAuthor3, DEFAULT_FOOTER_CREDITS.coAuthor3),
    };

    const row = await ctx.db
      .query("footerCredits")
      .withIndex("by_key", (q) => q.eq("key", FOOTER_SETTINGS_KEY))
      .first();
    const patch = {
      ...next,
      updatedAt: Date.now(),
      updatedBy: user.tag ?? undefined,
    };
    if (row) {
      await ctx.db.patch(row._id, patch);
    } else {
      await ctx.db.insert("footerCredits", {
        key: FOOTER_SETTINGS_KEY,
        ...patch,
      });
    }
    return next;
  },
});
