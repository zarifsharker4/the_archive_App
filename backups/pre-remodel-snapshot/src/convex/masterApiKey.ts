import { getAuthUserId } from "@convex-dev/auth/server";
import { v } from "convex/values";
import { internalQuery, mutation, query, type MutationCtx } from "./_generated/server";
import { findOwnerUser, isOwnerTag } from "./util";

/**
 * The Dungeon Master's tag.
 *
 * Compared **case-insensitively** everywhere in this file. The tag is unique in
 * the database (`users.findByTag` lowercases before its duplicate check), but
 * the row that actually carries `role: "master_owner"` is stored as
 * `@zarif_sarker`. A case-sensitive `!==` against `@Zarif_Sarker` therefore
 * denied the real owner access to his own key manager — and, more importantly
 * for this module, meant the guard could never authorize anyone at all.
 */
function isMaster(user: { tag?: string } | null): boolean {
  return isOwnerTag(user?.tag);
}

async function requireMasterOwner(ctx: MutationCtx) {
  const userId = await getAuthUserId(ctx);
  if (!userId) {
    throw new Error("You must be signed in to manage API keys.");
  }
  const user = await ctx.db.get(userId);
  if (!user || !isMaster(user)) {
    throw new Error("Only the Dungeon Master (@Zarif_Sarker) can manage the system-wide API key.");
  }
  return userId;
}

/** Set the system-wide OpenRouter API key (Dungeon Master only). */
export const setOpenRouterKey = mutation({
  args: {
    key: v.string(),
  },
  handler: async (ctx, args) => {
    const userId = await requireMasterOwner(ctx);
    await ctx.db.patch(userId, {
      openrouterApiKey: args.key.trim(),
    });
    return { success: true };
  },
});

/** Remove the system-wide OpenRouter API key (Dungeon Master only). */
export const removeOpenRouterKey = mutation({
  args: {},
  handler: async (ctx) => {
    const userId = await requireMasterOwner(ctx);
    await ctx.db.patch(userId, {
      openrouterApiKey: undefined,
    });
    return { success: true };
  },
});

/**
 * Read the system-wide OpenRouter key (Dungeon Master only).
 *
 * Formerly misnamed `getSystemOpenRouterKey`, which returned the Master's key
 * to *any* signed-in caller — including anonymous `@guest` sessions — so any
 * visitor could sign in as a guest and read the owner's paid credential
 * verbatim. It is now Master-scoped. The identical guard is applied inside the
 * `by_tag` lookup so a caller cannot read it by guessing a tag.
 */
export const getOpenRouterKey = query({
  args: {},
  handler: async (ctx) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) return null;
    const user = await ctx.db.get(userId);
    if (!user || !isMaster(user)) return null;
    return user.openrouterApiKey ?? null;
  },
});

/**
 * Server-side read of the system key for internal callers (`chat:send`).
 *
 * `internalQuery` functions are not callable from a client at all, which is
 * what makes them the right home for a value that must reach the model API but
 * never a browser.
 */
/**
 * Harrington AI's dedicated master key (Gemini / Google AI Studio).
 *
 * Same guard as the OpenRouter key: only the Dungeon Master can read or write it,
 * and every ordinary member simply inherits it server-side. Regular users and
 * Co-Owners never receive it in any response — the read queries below are
 * Master-gated, and `users.currentUser` strips the field for non-owners.
 */
export const setHarringtonKey = mutation({
  args: { key: v.string() },
  handler: async (ctx, args) => {
    const userId = await requireMasterOwner(ctx);
    const clean = args.key.trim();
    if (clean.length < 16) {
      throw new Error("That does not look like a full API key.");
    }
    await ctx.db.patch(userId, { harringtonApiKey: clean });
    return { success: true };
  },
});

export const removeHarringtonKey = mutation({
  args: {},
  handler: async (ctx) => {
    const userId = await requireMasterOwner(ctx);
    await ctx.db.patch(userId, { harringtonApiKey: undefined });
    return { success: true };
  },
});

/** Read the Harrington master key (Dungeon Master only; null for everyone else). */
export const getHarringtonKey = query({
  args: {},
  handler: async (ctx) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) return null;
    const user = await ctx.db.get(userId);
    if (!user || !isMaster(user)) return null;
    return user.harringtonApiKey ?? null;
  },
});

/** Server-side read of the Harrington key for the streaming endpoint. */
export const readHarringtonKey = internalQuery({
  args: {},
  handler: async (ctx): Promise<string | null> => {
    const user = await findOwnerUser(ctx.db);
    const key = (user?.harringtonApiKey ?? "").trim();
    return key.length > 0 ? key : null;
  },
});

/**
 * The Grammar & Emotion Fixer's dedicated key (Dungeon Master only).
 *
 * Deliberately separate from `openrouterApiKey`: the fixer is an optional
 * messaging utility, and an owner may want its spend on its own credential.
 * When this is empty the fixer transparently uses the existing system key
 * (see `convex/grammarFixer.ts`), so nothing needs configuring by default.
 */
export const setGrammarFixerKey = mutation({
  args: { key: v.string() },
  handler: async (ctx, args) => {
    const userId = await requireMasterOwner(ctx);
    const clean = args.key.trim();
    if (clean.length < 16) {
      throw new Error("That does not look like a full API key.");
    }
    await ctx.db.patch(userId, { grammarFixerApiKey: clean });
    return { success: true };
  },
});

export const removeGrammarFixerKey = mutation({
  args: {},
  handler: async (ctx) => {
    const userId = await requireMasterOwner(ctx);
    await ctx.db.patch(userId, { grammarFixerApiKey: undefined });
    return { success: true };
  },
});

/** Read the dedicated fixer key (Dungeon Master only; null for everyone else). */
export const getGrammarFixerKey = query({
  args: {},
  handler: async (ctx) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) return null;
    const user = await ctx.db.get(userId);
    if (!user || !isMaster(user)) return null;
    return user.grammarFixerApiKey ?? null;
  },
});

/** Server-only read of the dedicated fixer key, for `grammarFixer.fixMessage`. */
export const readGrammarFixerKey = internalQuery({
  args: {},
  handler: async (ctx): Promise<string | null> => {
    const user = await findOwnerUser(ctx.db);
    const key = (user?.grammarFixerApiKey ?? "").trim();
    return key.length > 0 ? key : null;
  },
});

/**
 * Which master keys exist, for the Dungeon Master's own key manager.
 *
 * Booleans and masked hints only — enough for the owner to see that all four
 * assistants have a key without shipping the secrets into a dashboard view.
 * The full values stay reachable through the dedicated, Master-gated queries.
 */
export const getKeyOverview = query({
  args: {},
  handler: async (ctx) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) return null;
    const user = await ctx.db.get(userId);
    if (!user || !isMaster(user)) return null;

    const mask = (value: string | undefined) => {
      const key = (value ?? "").trim();
      if (!key) return null;
      if (key.length <= 12) return "••••••";
      return `${key.slice(0, 6)}…${key.slice(-4)}`;
    };

    return {
      openrouter: mask(user.openrouterApiKey),
      harrington: mask(user.harringtonApiKey),
      grammarFixer: mask(user.grammarFixerApiKey),
      // Deployment-bound keys are never readable by anyone; they are reported
      // as a presence flag so the owner can tell "bound" from "missing".
      deployment: {
        gemini: Boolean(
          (process.env.GEMINI_API_KEY ??
            process.env.GOOGLE_API_KEY ??
            "").trim(),
        ),
        henderson: Boolean(
          (process.env.HENDERSON_AI_OPENROUTER_KEY ??
            process.env.OPENROUTER_API_KEY ??
            "").trim(),
        ),
        archive: Boolean(
          (process.env.ARCHIVE_AI_OPENROUTER_KEY ??
            process.env.OPENROUTER_API_KEY ??
            "").trim(),
        ),
        harrington: Boolean(
          (process.env.HARRINGTON_AI_API_KEY ?? "").trim(),
        ),
        grammarFixer: Boolean(
          (process.env.GRAMMAR_FIXER_OPENROUTER_KEY ??
            process.env.OPENROUTER_API_KEY ??
            "").trim(),
        ),
      },
    };
  },
});

export const readSystemKey = internalQuery({
  args: {},
  handler: async (ctx): Promise<string | null> => {
    // Resolved through the shared case-insensitive owner lookup rather than an
    // exact `by_tag` match, so the key is found whichever casing the owner's
    // row happens to carry.
    const user = await findOwnerUser(ctx.db);
    const key = (user?.openrouterApiKey ?? "").trim();
    return key.length > 0 ? key : null;
  },
});
