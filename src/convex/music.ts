import { getAuthUserId } from "@convex-dev/auth/server";
import { v } from "convex/values";
import { mutation, query, type MutationCtx } from "./_generated/server";
import { isOwnerTag, requireUser } from "./util";

/**
 * CLOUD BACKGROUND-MUSIC LIBRARY.
 *
 * The Themes, Music, UI & Scaling Presets catalogue (`src/lib/music-vault.ts`) addresses 25
 * fixed tracks by a stable id ("kids", "eulogy", …). Until now the audio had to
 * live either in an object bucket configured at build time
 * (`VITE_MUSIC_BUCKET_URL`) or in the packaged `/audio/vault` mount — so on the
 * live deployment nothing resolved, the player fell back to a generated stem,
 * and the ambient bed played a random unrelated track.
 *
 * This module makes Convex Storage the source of truth instead:
 *
 *   • `musicTracks` maps a catalogue id to an uploaded file in `_storage`;
 *   • `list` resolves those files to signed URLs so any member can stream or
 *     download the **real** track from the cloud, on any device;
 *   • `uploadUrl` + `attach` let the Dungeon Master put an owned master in place
 *     from inside the app — no rebuild, no bucket env var;
 *   • `detach` removes a row (and its bytes) again.
 *
 * Only a catalogue id is accepted, so storage cannot be used as a general file
 * dump, and every write is Dungeon Master only. The catalogue itself (title,
 * artist, palette, runtime) stays in the frontend registry — the database only
 * answers "which file is this track".
 */

/** Ids the frontend may ask for: lowercase slug, bounded length. */
const TRACK_ID_RE = /^[a-z0-9][a-z0-9-]{0,63}$/;

/** Custom (owner-added) tracks address the module with `custom-…` ids. */
const CUSTOM_PREFIX = "custom-";

const MOODS = ["ambient", "cinematic", "lofi", "synthwave"] as const;

function cleanMeta(rawText: string | undefined, max: number): string | undefined {
  const value = (rawText ?? "").trim();
  return value ? value.slice(0, max) : undefined;
}


/** 40 MB per master — comfortably above a lossless 6-minute track. */
const MAX_BYTES = 40 * 1024 * 1024;

const AUDIO_MIME_RE = /^audio\/[a-z0-9.+-]+$/i;

async function requireMaster(ctx: MutationCtx) {
  const { userId, user } = await requireUser(ctx);
  if (!isOwnerTag(user.tag)) {
    throw new Error("Only the Dungeon Master can manage the cloud music library.");
  }
  return userId;
}

/**
 * Every track that currently has a cloud master, with a playable URL.
 *
 * Guests and regular members both read this: it only exposes the app's own
 * catalogue audio, never an upload URL or another member's data. A storage URL
 * that cannot be signed (the object was deleted out from under the row) is
 * reported as `url: null` so the client falls back instead of failing.
 */
export const list = query({
  args: {},
  handler: async (ctx) => {
    // Returns an empty library instead of throwing when the session has not
    // attached yet. `useQuery` re-throws a query error during render, and the
    // app shell subscribes to this list on mount — a throw here would blank the
    // whole dashboard for the few milliseconds before auth settles.
    const userId = await getAuthUserId(ctx);
    if (!userId) return [];
    const rows = await ctx.db.query("musicTracks").collect();
    const tracks = [];
    for (const row of rows) {
      const url = await ctx.storage.getUrl(row.storageId);
      tracks.push({
        trackId: row.trackId,
        url,
        bytes: row.bytes,
        mime: row.mime,
        uploadedAt: row.uploadedAt,
        custom: row.custom,
        title: row.title,
        artist: row.artist,
        mood: row.mood,
        bpm: row.bpm,
        durationSec: row.durationSec,
      });
    }
    tracks.sort((a, b) => a.trackId.localeCompare(b.trackId));
    return tracks;
  },
});

/** Upload target for one master. Dungeon Master only. */
export const uploadUrl = mutation({
  args: { trackId: v.string() },
  handler: async (ctx, { trackId }) => {
    await requireMaster(ctx);
    const id = trackId.trim().toLowerCase();
    if (id.startsWith(CUSTOM_PREFIX)) {
      throw new Error("Custom tracks upload through the custom flow.");
    }
    if (!TRACK_ID_RE.test(id)) throw new Error("Unknown catalogue track id.");
    return await ctx.storage.generateUploadUrl();
  },
});

/** Upload target for one owner-added track. Dungeon Master only. */
export const uploadCustomUrl = mutation({
  args: {},
  handler: async (ctx) => {
    await requireMaster(ctx);
    return await ctx.storage.generateUploadUrl();
  },
});

/**
 * Bind an uploaded file to a catalogue id, replacing any previous master.
 *
 * The previous blob is deleted on replacement so re-uploading does not quietly
 * accumulate storage. Size and MIME come from Convex's own metadata rather than
 * the client's claim, so a mislabelled upload cannot masquerade as audio.
 */
export const attach = mutation({
  args: {
    trackId: v.string(),
    storageId: v.id("_storage"),
  },
  handler: async (ctx, { trackId, storageId }) => {
    const userId = await requireMaster(ctx);
    const id = trackId.trim().toLowerCase();
    if (id.startsWith(CUSTOM_PREFIX)) throw new Error("Custom tracks attach through attachCustom.");
    if (!TRACK_ID_RE.test(id)) throw new Error("Unknown catalogue track id.");

    const meta = await ctx.db.system.get(storageId);
    if (!meta) throw new Error("That upload was not found — try again.");
    if (meta.size <= 0) throw new Error("That file is empty.");
    if (meta.size > MAX_BYTES) {
      throw new Error("That track is larger than the 40 MB limit.");
    }
    if (!AUDIO_MIME_RE.test(meta.contentType ?? "")) {
      throw new Error("That file is not audio — upload an MP3, M4A or OGG.");
    }

    const existing = await ctx.db
      .query("musicTracks")
      .withIndex("by_track", (q) => q.eq("trackId", id))
      .first();

    if (existing) {
      if (existing.storageId !== storageId) {
        await ctx.storage.delete(existing.storageId);
      }
      await ctx.db.patch(existing._id, {
        storageId,
        bytes: meta.size,
        mime: meta.contentType ?? "audio/mpeg",
        uploadedAt: Date.now(),
        uploadedBy: userId,
      });
    } else {
      await ctx.db.insert("musicTracks", {
        trackId: id,
        storageId,
        bytes: meta.size,
        mime: meta.contentType ?? "audio/mpeg",
        uploadedAt: Date.now(),
        uploadedBy: userId,
      });
    }

    return { trackId: id, bytes: meta.size };
  },
});

/**
 * Bind an uploaded file to a NEW owner-added track.
 *
 * Custom tracks live in the same `musicTracks` table under a `custom-…` id so
 * `music.list` publishes them to every user reactively — the vault counter and
 * every open Music tab update the moment the master saves. The server keeps
 * the only copy of the metadata (title, artist, mood, bpm, runtime), so every
 * device renders the same card whatever the uploader typed.
 */
export const attachCustom = mutation({
  args: {
    trackId: v.string(),
    storageId: v.id("_storage"),
    title: v.string(),
    artist: v.string(),
    mood: v.string(),
    bpm: v.optional(v.number()),
    durationSec: v.number(),
  },
  handler: async (ctx, { trackId, storageId, title, artist, mood, bpm, durationSec }) => {
    const userId = await requireMaster(ctx);
    const id = trackId.trim().toLowerCase();
    if (!id.startsWith(CUSTOM_PREFIX) || !TRACK_ID_RE.test(id)) {
      throw new Error("Custom track ids must start with custom-.");
    }
    const meta = await ctx.db.system.get(storageId);
    if (!meta) throw new Error("That upload was not found — try again.");
    if (meta.size <= 0) throw new Error("That file is empty.");
    if (meta.size > MAX_BYTES) {
      throw new Error("That track is larger than the 40 MB limit.");
    }
    if (!AUDIO_MIME_RE.test(meta.contentType ?? "")) {
      throw new Error("That file is not audio — upload an MP3, M4A or OGG.");
    }
    const cleanTitle = cleanMeta(title, 80);
    if (!cleanTitle) throw new Error("Give the track a title.");
    const cleanMood = (MOODS as readonly string[]).includes(mood)
      ? mood
      : "ambient";
    const cleanBpm = typeof bpm === "number" && Number.isFinite(bpm) ? Math.round(bpm) : undefined;
    if (cleanBpm !== undefined && (cleanBpm < 20 || cleanBpm > 400)) {
      throw new Error("BPM must be between 20 and 400.");
    }
    if (!Number.isFinite(durationSec) || durationSec <= 0 || durationSec > 3600) {
      throw new Error("Duration must be under one hour.");
    }

    const existing = await ctx.db
      .query("musicTracks")
      .withIndex("by_track", (q) => q.eq("trackId", id))
      .first();

    const fields = {
      trackId: id,
      storageId,
      bytes: meta.size,
      mime: meta.contentType ?? "audio/mpeg",
      uploadedAt: Date.now(),
      uploadedBy: userId,
      custom: true,
      title: cleanTitle,
      artist: cleanMeta(artist, 60) ?? "Archive Vault",
      mood: cleanMood,
      bpm: cleanBpm,
      durationSec: Math.round(durationSec),
    };

    if (existing) {
      if (existing.storageId !== storageId) {
        await ctx.storage.delete(existing.storageId);
      }
      await ctx.db.patch(existing._id, fields);
    } else {
      await ctx.db.insert("musicTracks", fields);
    }

    return { trackId: id, bytes: meta.size };
  },
});

/**
 * Dungeon Master edits and removals on top of the vault, readable by everyone.
 *
 * Only the delta lives here: the curated catalogue stays in the frontend
 * registry and the audio bytes stay in `musicTracks`, so editing a title or
 * deleting a track never rewrites a shipped catalogue entry or touches the
 * stored master of another track.
 */
export const overrides = query({
  args: {},
  handler: async (ctx) => {
    // Same guard as `list`: an unauthenticated first paint returns an empty
    // delta instead of throwing, so the dashboard never blanks on mount.
    const userId = await getAuthUserId(ctx);
    if (!userId) return [];
    const rows = await ctx.db.query("musicOverrides").collect();
    return rows
      .map((row) => ({
        trackId: row.trackId,
        title: row.title,
        artist: row.artist,
        info: row.info,
        mood: row.mood,
        bpm: row.bpm,
        durationSec: row.durationSec,
        removed: row.removed === true,
        updatedAt: row.updatedAt,
      }))
      .sort((a, b) => a.trackId.localeCompare(b.trackId));
  },
});

/**
 * Edit a track's metadata (title, artist, liner notes, category, BPM, runtime).
 *
 * Works for both curated catalogue tracks and owner-added ones: the change is
 * stored in `musicOverrides` and published to every client through
 * `music.overrides`, while the original catalogue entry and the uploaded master
 * stay exactly as they were. Dungeon Master only.
 */
export const updateMeta = mutation({
  args: {
    trackId: v.string(),
    title: v.string(),
    artist: v.optional(v.string()),
    info: v.optional(v.string()),
    mood: v.optional(v.string()),
    bpm: v.optional(v.number()),
    durationSec: v.optional(v.number()),
  },
  handler: async (ctx, { trackId, title, artist, info, mood, bpm, durationSec }) => {
    const userId = await requireMaster(ctx);
    const id = trackId.trim().toLowerCase();
    if (!TRACK_ID_RE.test(id)) throw new Error("Unknown track id.");

    const cleanTitle = cleanMeta(title, 80);
    if (!cleanTitle) throw new Error("Give the track a title.");

    let cleanMood: string | undefined;
    if (mood !== undefined) {
      if (!(MOODS as readonly string[]).includes(mood)) {
        throw new Error("Unknown category.");
      }
      cleanMood = mood;
    }

    let cleanBpm: number | undefined;
    if (bpm !== undefined) {
      if (!Number.isFinite(bpm)) throw new Error("BPM must be a number.");
      cleanBpm = Math.round(bpm);
      if (cleanBpm < 20 || cleanBpm > 400) {
        throw new Error("BPM must be between 20 and 400.");
      }
    }

    let cleanDuration: number | undefined;
    if (durationSec !== undefined) {
      if (!Number.isFinite(durationSec)) {
        throw new Error("Duration must be a number.");
      }
      cleanDuration = Math.round(durationSec);
      if (cleanDuration <= 0 || cleanDuration > 3600) {
        throw new Error("Duration must be under one hour.");
      }
    }

    const fields = {
      title: cleanTitle,
      artist: cleanMeta(artist, 60),
      info: cleanMeta(info, 400),
      mood: cleanMood,
      bpm: cleanBpm,
      durationSec: cleanDuration,
      updatedAt: Date.now(),
      updatedBy: userId,
    };

    const existing = await ctx.db
      .query("musicOverrides")
      .withIndex("by_track", (q) => q.eq("trackId", id))
      .first();

    if (existing) {
      // `removed` is deliberately untouched: editing must never resurrect a
      // track the Master deleted from the vault.
      await ctx.db.patch(existing._id, fields);
    } else {
      await ctx.db.insert("musicOverrides", { trackId: id, ...fields });
    }

    return { trackId: id };
  },
});

/**
 * Permanently remove a track from the vault.
 *
 * Curated catalogue tracks are hidden with a `removed` override so every
 * client stops listing and playing them; owner-added tracks lose their row and
 * their bytes outright. Either way only THIS track is affected — no other
 * master, row or file is touched. Dungeon Master only.
 */
export const deleteTrack = mutation({
  args: { trackId: v.string() },
  handler: async (ctx, { trackId }) => {
    const userId = await requireMaster(ctx);
    const id = trackId.trim().toLowerCase();
    if (!TRACK_ID_RE.test(id)) throw new Error("Unknown track id.");

    const master = await ctx.db
      .query("musicTracks")
      .withIndex("by_track", (q) => q.eq("trackId", id))
      .first();
    if (master) {
      await ctx.db.delete(master._id);
      await ctx.storage.delete(master.storageId);
    }

    const existing = await ctx.db
      .query("musicOverrides")
      .withIndex("by_track", (q) => q.eq("trackId", id))
      .first();

    if (id.startsWith(CUSTOM_PREFIX)) {
      // The track no longer exists anywhere: keep no tombstone behind.
      if (existing) await ctx.db.delete(existing._id);
      return { trackId: id, removed: true };
    }

    const fields = {
      title: undefined,
      artist: undefined,
      info: undefined,
      mood: undefined,
      bpm: undefined,
      durationSec: undefined,
      removed: true,
      updatedAt: Date.now(),
      updatedBy: userId,
    };
    if (existing) await ctx.db.patch(existing._id, fields);
    else await ctx.db.insert("musicOverrides", { trackId: id, ...fields });

    return { trackId: id, removed: true };
  },
});

/** Remove a cloud master (and its bytes). Dungeon Master only. */
export const detach = mutation({
  args: { trackId: v.string() },
  handler: async (ctx, { trackId }) => {
    await requireMaster(ctx);
    const id = trackId.trim().toLowerCase();
    const existing = await ctx.db
      .query("musicTracks")
      .withIndex("by_track", (q) => q.eq("trackId", id))
      .first();
    if (!existing) return { removed: false };
    await ctx.db.delete(existing._id);
    await ctx.storage.delete(existing.storageId);
    return { removed: true };
  },
});
