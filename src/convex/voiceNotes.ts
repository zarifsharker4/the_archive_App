import { v } from "convex/values";
import { Doc } from "./_generated/dataModel";
import { mutation, query } from "./_generated/server";
import { isOwner } from "./referrals";
import { requireUser, type AuthedCtx } from "./util";

/**
 * Voice Notebook transcripts (Specification Section 7).
 *
 * Speech-to-Text runs entirely in the browser (Web Speech API, Bengali +
 * English); only the finished transcript is persisted. The API is gated so
 * free accounts cannot read or write transcripts at all — that is enforced
 * here, not just hidden in the UI.
 */

export const LANGUAGES = [
  { id: "bn-BD", label: "বাংলা · Bengali", short: "BN" },
  { id: "en-US", label: "English", short: "EN" },
] as const;

/** Access gate: Pro-unlocked accounts and the master owner only. */
async function requirePro(ctx: AuthedCtx) {
  const { userId, user } = await requireUser(ctx);
  const pro = !!user.proUnlocked || isOwner(user);
  if (!pro) {
    throw new Error("Voice Notebook is a Pro feature. Unlock Pro to record transcripts.");
  }
  return { userId, user };
}

export const listVoiceNotes = query({
  args: {},
  handler: async (ctx): Promise<Doc<"voiceNotes">[]> => {
    const { userId } = await requirePro(ctx);
    const rows = await ctx.db
      .query("voiceNotes")
      .withIndex("by_owner", (q) => q.eq("ownerId", userId))
      .collect();
    return rows.sort((a, b) => b.createdAt - a.createdAt);
  },
});

export const saveVoiceNote = mutation({
  args: {
    title: v.string(),
    transcript: v.string(),
    language: v.string(),
    durationMs: v.optional(v.number()),
  },
  handler: async (ctx, { title, transcript, language, durationMs }) => {
    const { userId, user } = await requirePro(ctx);
    const clean = transcript.trim();
    if (!clean) throw new Error("Nothing was transcribed");

    const autoTitle = clean.split("\n").find((l) => l.trim())?.slice(0, 60) ?? "Voice note";
    return await ctx.db.insert("voiceNotes", {
      ownerId: userId,
      ownerTag: user.tag ?? "@anonymous",
      title: title.trim() || autoTitle,
      transcript: clean,
      language,
      durationMs,
      createdAt: Date.now(),
    });
  },
});

export const renameVoiceNote = mutation({
  args: { id: v.id("voiceNotes"), title: v.string() },
  handler: async (ctx, { id, title }) => {
    const { user } = await requirePro(ctx);
    const row = await ctx.db.get(id);
    if (!row || row.ownerId !== user._id) throw new Error("Transcript not found");
    const clean = title.trim();
    if (!clean) throw new Error("Title cannot be empty");
    await ctx.db.patch(id, { title: clean.slice(0, 120) });
    return { ok: true };
  },
});

export const deleteVoiceNote = mutation({
  args: { id: v.id("voiceNotes") },
  handler: async (ctx, { id }) => {
    const { user } = await requirePro(ctx);
    const row = await ctx.db.get(id);
    if (!row || row.ownerId !== user._id) throw new Error("Transcript not found");
    await ctx.db.delete(id);
    return { ok: true };
  },
});