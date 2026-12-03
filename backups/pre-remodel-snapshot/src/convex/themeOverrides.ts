import { v } from "convex/values";
import { mutation, query } from "./_generated/server";
import { isOwnerTag, requireUser } from "./util";

/**
 * Master Controls — live theme labels.
 *
 * The 30-theme registry lives in `src/lib/themes.ts` and is baked into the
 * build, so a rename used to mean editing code and shipping a release. This
 * module stores only the delta (a display label + tagline per theme id), which
 * the Themes gallery merges over the registry at render time. Nothing about a
 * theme's palette or CSS tokens can be changed here — only what it is called.
 *
 * Reads are public (the names are cosmetic); every write is Master-only.
 */

const THEME_ID_RE = /^[a-z0-9][a-z0-9-]{0,63}$/;

async function requireMaster(ctx: Parameters<typeof requireUser>[0]) {
  const { user } = await requireUser(ctx);
  if (!isOwnerTag(user.tag)) {
    throw new Error("Dungeon Master privileges required");
  }
  return user;
}

export interface ThemeOverride {
  themeId: string;
  label: string;
  tagline: string;
  updatedAt: number;
}

export const list = query({
  args: {},
  handler: async (ctx): Promise<ThemeOverride[]> => {
    const rows = await ctx.db.query("themeOverrides").take(200);
    return rows.map((row) => ({
      themeId: row.themeId,
      label: row.label,
      tagline: row.tagline,
      updatedAt: row.updatedAt,
    }));
  },
});

/** Master-only: rename a theme (display label + tagline). */
export const rename = mutation({
  args: {
    themeId: v.string(),
    label: v.string(),
    tagline: v.optional(v.string()),
  },
  handler: async (ctx, { themeId, label, tagline }) => {
    const user = await requireMaster(ctx);
    const id = themeId.trim().toLowerCase();
    if (!THEME_ID_RE.test(id)) throw new Error("Unknown theme id");

    const cleanLabel = label.trim().slice(0, 64);
    if (!cleanLabel) throw new Error("A theme needs a name");
    const cleanTagline = (tagline ?? "").trim().slice(0, 140);

    const row = await ctx.db
      .query("themeOverrides")
      .withIndex("by_theme", (q) => q.eq("themeId", id))
      .first();
    const patch = {
      label: cleanLabel,
      tagline: cleanTagline,
      updatedAt: Date.now(),
      updatedBy: user.tag ?? undefined,
    };
    if (row) {
      await ctx.db.patch(row._id, patch);
    } else {
      await ctx.db.insert("themeOverrides", { themeId: id, ...patch });
    }
    return { themeId: id, label: cleanLabel, tagline: cleanTagline };
  },
});

/** Master-only: restore one theme's shipped name (or every theme's). */
export const reset = mutation({
  args: { themeId: v.optional(v.string()) },
  handler: async (ctx, { themeId }) => {
    await requireMaster(ctx);
    if (!themeId) {
      const rows = await ctx.db.query("themeOverrides").take(200);
      for (const row of rows) await ctx.db.delete(row._id);
      return { reset: rows.length };
    }
    const id = themeId.trim().toLowerCase();
    const rows = await ctx.db
      .query("themeOverrides")
      .withIndex("by_theme", (q) => q.eq("themeId", id))
      .collect();
    for (const row of rows) await ctx.db.delete(row._id);
    return { reset: rows.length };
  },
});
