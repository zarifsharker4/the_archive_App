/**
 * VECNA CONSOLE — the Dungeon Master's media surface inside The Grid.
 *
 * The console reuses the same thread, 27-key OpenRouter pool and Discord
 * channel as the bridge, and adds the two things a channel-only surface cannot
 * do:
 *
 *   • the Dungeon Master can attach an image, a video or any file from The
 *     Grid, and Vecna reads it (vision model for images and decoded video
 *     frames, extracted text for documents, honest metadata as the fallback);
 *   • the original bytes can be forwarded to the Vecna Discord channel on
 *     request, through the bot token when it is configured and the existing
 *     channel webhook otherwise.
 *
 * Every entry point below re-reads the session and requires the canonical
 * Dungeon Master tag. Co-Owners can chat in the header widget, but the media
 * console and Discord dispatch are the Dungeon Master's alone.
 */

import { getAuthUserId } from "@convex-dev/auth/server";
import { ConvexError, v } from "convex/values";
import type { Id } from "./_generated/dataModel";
import { internal } from "./_generated/api";
import {
  action,
  internalMutation,
  internalQuery,
  mutation,
  query,
  type ActionCtx,
  type MutationCtx,
} from "./_generated/server";
import { isOwnerTag } from "./util";
import { keysForOption, modelsForOption } from "./aiHandlerConfig";
import { resolveEndpoint } from "./apiHandler";
import { sendDiscord, VECNA_DISCORD_WEBHOOK_URL } from "./archiveGateway";
import { conversationalReply, type ChatEngine } from "./vecna";

/** The channel the console posts to. Mirrors `discordBridge.DEFAULT_CHANNEL_ID`. */
export const VECNA_CHANNEL_ID = "1575800566108528713";

/** Bytes Discord accepts in one upload, kept well below the 25 MB bot cap. */
const DISCORD_FILE_LIMIT = 24 * 1024 * 1024;
/** Ceiling for what we send to a vision model in one data URL. */
const VISION_IMAGE_LIMIT = 6 * 1024 * 1024;
/** Extracted text handed to the model instead of a giant document. */
const TEXT_EXTRACT_CHARS = 12_000;
/** Turns of shared history the console sends to the model. */
const CONSOLE_HISTORY_TURNS = 24;
const MAX_CHAT_CHARS = 1000;

const VISION_MODELS = [
  "google/gemini-2.5-flash",
  "openai/gpt-4o-mini",
  "google/gemini-2.0-flash-001",
];

const TEXTUAL_MIME = /^text\/|json|xml|csv|markdown|javascript|typescript|x-yaml|sql/i;
const TEXTUAL_EXT =
  /\.(txt|md|markdown|json|csv|tsv|log|ya?ml|xml|html?|css|js|jsx|ts|tsx|py|rb|go|rs|java|kt|c|h|cpp|sh|sql|env|ini|toml)$/i;

type MediaKind = "image" | "video" | "file";

type MediaDoc = {
  _id: string;
  ownerId: string;
  storageId: Id<"_storage">;
  previewStorageId?: Id<"_storage">;
  fileName: string;
  mime: string;
  kind: string;
  size: number;
  analysis?: string;
};

function mediaKindOf(mime: string, fileName: string): MediaKind {
  if (/^image\//i.test(mime)) return "image";
  if (/^video\//i.test(mime)) return "video";
  if (/^audio\//i.test(mime)) return "file";
  if (TEXTUAL_MIME.test(mime)) return "file";
  if (/\.(png|jpe?g|gif|webp|avif|bmp|heic|heif|svg)$/i.test(fileName)) return "image";
  if (/\.(mp4|webm|mov|m4v|mkv|ogv|avi)$/i.test(fileName)) return "video";
  return "file";
}

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";
  const units = ["B", "KB", "MB", "GB"];
  const index = Math.min(units.length - 1, Math.floor(Math.log(bytes) / Math.log(1024)));
  const value = bytes / 1024 ** index;
  return `${value >= 10 || index === 0 ? Math.round(value) : value.toFixed(1)} ${units[index]}`;
}

/** Base64 without Buffer, so the same code runs in every Convex isolate. */
function toBase64(bytes: Uint8Array): string {
  let binary = "";
  const chunk = 0x8000;
  for (let offset = 0; offset < bytes.length; offset += chunk) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + chunk));
  }
  return btoa(binary);
}

function uniqueStrings(values: string[]): string[] {
  return [...new Set(values.map((value) => value.trim()).filter(Boolean))];
}

async function fetchWithBudget(
  url: string,
  init: RequestInit,
  timeoutMs: number,
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

/** Session gate: the canvas, the mutations and the actions all use this. */
async function requireDungeonMaster(
  ctx: MutationCtx,
): Promise<{ userId: Id<"users">; tag: string }> {
  const userId = await getAuthUserId(ctx);
  if (!userId) throw new ConvexError("Sign in as the Dungeon Master to use Vecna.");
  const user = await ctx.db.get(userId);
  if (!user || !isOwnerTag(user.tag)) {
    throw new ConvexError(
      "Vecna's console is exclusive to the Dungeon Master account.",
    );
  }
  return { userId: user._id, tag: user.tag ?? "@Zarif_Sarker" };
}

/** Console status for the Grid tile and the page header. Dungeon Master only. */
export const getConsole = query({
  args: {},
  handler: async (ctx) => {
    const denied = {
      isOwner: false,
      channelId: VECNA_CHANNEL_ID,
      botConfigured: false,
      enabled: false,
    };
    const userId = await getAuthUserId(ctx);
    if (!userId) return denied;
    const user = await ctx.db.get(userId);
    if (!user || !isOwnerTag(user.tag)) return denied;

    const row = await ctx.db
      .query("vecnaSettings")
      .withIndex("by_key", (q) => q.eq("key", "discord.bot"))
      .first();
    const botToken = (process.env.DISCORD_BOT_TOKEN ?? row?.botToken ?? "").trim();
    const flag = await ctx.db
      .query("vecnaSettings")
      .withIndex("by_key", (q) => q.eq("key", "vecna.enabled"))
      .first();

    return {
      isOwner: true,
      channelId: process.env.DISCORD_CHANNEL_ID ?? row?.channelId ?? VECNA_CHANNEL_ID,
      botConfigured: botToken.length > 0,
      enabled: flag?.enabled ?? true,
    };
  },
});

/** One upload from The Grid, recorded against the Dungeon Master. */
export const registerMedia = mutation({
  args: {
    storageId: v.string(),
    previewStorageId: v.optional(v.string()),
    fileName: v.string(),
    mime: v.string(),
    size: v.number(),
  },
  handler: async (ctx, args) => {
    const { userId } = await requireDungeonMaster(ctx);
    const fileName = args.fileName.trim().slice(0, 180);
    if (!fileName) throw new ConvexError("That upload had no file name.");

    // Convex's data model type does not list the `_storage` system table, so the
    // id is narrowed the same way `files.ts` does it and validated against the
    // real storage table before it is written to a document.
    const storageId = args.storageId as Id<"_storage">;
    const meta = await ctx.db.system.get("_storage", storageId).catch(() => null);
    if (!meta) {
      throw new ConvexError("That upload is no longer in storage. Try attaching it again.");
    }

    const previewId = args.previewStorageId
      ? (args.previewStorageId as Id<"_storage">)
      : null;
    const mime = (args.mime || meta.contentType || "application/octet-stream").trim();
    const size =
      Number.isFinite(args.size) && args.size > 0 ? Math.round(args.size) : meta.size;

    const mediaId = await ctx.db.insert("vecnaMedia", {
      ownerId: userId,
      storageId,
      ...(previewId ? { previewStorageId: previewId } : {}),
      fileName,
      mime,
      kind: mediaKindOf(mime, fileName),
      size,
      createdAt: Date.now(),
    });

    return { mediaId };
  },
});

export const mediaByIdInternal = internalQuery({
  args: { mediaId: v.string() },
  handler: async (ctx, { mediaId }) => {
    const id = ctx.db.normalizeId("vecnaMedia", mediaId);
    if (!id) return null;
    return await ctx.db.get(id);
  },
});

export const saveMediaAnalysisInternal = internalMutation({
  args: {
    mediaId: v.string(),
    analysis: v.string(),
    engine: v.string(),
  },
  handler: async (ctx, { mediaId, analysis, engine }) => {
    const id = ctx.db.normalizeId("vecnaMedia", mediaId);
    if (!id) return { ok: false };
    const row = await ctx.db.get(id);
    if (!row) return { ok: false };
    await ctx.db.patch(row._id, {
      analysis: analysis.slice(0, 4000),
      analysisEngine: engine.slice(0, 60),
    });
    return { ok: true };
  },
});

export const markMediaForwardedInternal = internalMutation({
  args: { mediaId: v.string() },
  handler: async (ctx, { mediaId }) => {
    const id = ctx.db.normalizeId("vecnaMedia", mediaId);
    if (!id) return { ok: false };
    const row = await ctx.db.get(id);
    if (!row) return { ok: false };
    await ctx.db.patch(row._id, { forwardedAt: Date.now() });
    return { ok: true };
  },
});

/** Vision/analysis attempt against the shared 27-key pool. */
async function poolReadMedia(
  ctx: ActionCtx,
  prompt: string,
  imageDataUrl: string | null,
): Promise<{ text: string; engine: string }> {
  await ctx.runMutation(internal.aiPool.ensureSeeded, {}).catch(() => undefined);
  const config = await ctx
    .runQuery(internal.aiApiHandler.readHandlerConfigInternal, {})
    .catch(() => null);

  const keys = config
    ? [...keysForOption("vecna", config.vecna), ...keysForOption("system", config.system)]
    : [];
  const poolModels = config
    ? uniqueStrings([
        ...modelsForOption("vecna", config.vecna),
        ...modelsForOption("system", config.system),
      ])
    : [];
  const models = uniqueStrings([
    ...(imageDataUrl ? VISION_MODELS : []),
    ...poolModels,
    ...VISION_MODELS,
  ]).slice(0, 4);

  if (keys.length === 0 || models.length === 0) {
    return { text: "", engine: "standby" };
  }

  const content = imageDataUrl
    ? [
        { type: "text", text: prompt },
        { type: "image_url", image_url: { url: imageDataUrl } },
      ]
    : prompt;

  for (const candidate of keys.slice(0, 4)) {
    for (const model of models.slice(0, 2)) {
      try {
        const response = await fetchWithBudget(
          resolveEndpoint("openrouter"),
          {
            method: "POST",
            headers: {
              Authorization: `Bearer ${candidate.key}`,
              "Content-Type": "application/json",
              "HTTP-Referer": "https://thearchiveapp.vercel.app",
              "X-Title": "The Archive - Vecna media",
            },
            body: JSON.stringify({
              model,
              temperature: 0.2,
              max_tokens: 420,
              messages: [
                {
                  role: "system",
                  content:
                    "You are Vecna, inspecting files for The Archive's Dungeon Master. Be concrete and concise (max 160 words), plain text, no markdown headings. Never invent content that is not visible or present in the supplied material.",
                },
                { role: "user", content },
              ],
            }),
          },
          20_000,
        );
        if (!response.ok) continue;
        const data = (await response.json().catch(() => null)) as {
          choices?: { message?: { content?: string } }[];
        } | null;
        const reply = (data?.choices?.[0]?.message?.content ?? "").trim();
        if (reply) return { text: reply.slice(0, 2000), engine: `openrouter:${model}` };
      } catch {
        /* try the next candidate */
      }
    }
  }
  return { text: "", engine: "standby" };
}

/**
 * Read one upload. Images and video frames go to the vision pool; documents
 * have their text extracted; anything else returns honest metadata. A model
 * outage never fails the turn — the deterministic description still ships.
 */
async function analyzeMediaCore(
  ctx: ActionCtx,
  media: MediaDoc,
): Promise<{ analysis: string; engine: string }> {
  const readable = media.previewStorageId ?? media.storageId;
  const isImage = media.kind === "image";
  const isVideo = media.kind === "video";

  if (isImage || isVideo) {
    const blob = await ctx.storage.get(readable);
    if (blob && blob.size > 0 && blob.size <= VISION_IMAGE_LIMIT) {
      const bytes = new Uint8Array(await blob.arrayBuffer());
      const type = (blob.type || (isImage ? media.mime : "image/jpeg")).replace(/;.*$/, "");
      const dataUrl = `data:${type};base64,${toBase64(bytes)}`;
      const prompt = isImage
        ? `Inspect this image (${media.fileName}, ${formatBytes(media.size)}). Describe what is visible, transcribe any text you can read, and point out details the Dungeon Master would care about.`
        : `This is a decoded frame from the video "${media.fileName}" (${formatBytes(media.size)}). Describe the frame: subject, setting, visible text, and anything notable. The Dungeon Master will forward the full video separately.`;
      const answer = await poolReadMedia(ctx, prompt, dataUrl);
      if (answer.text) return { analysis: answer.text, engine: answer.engine };
      return {
        analysis: isImage
          ? `Image "${media.fileName}" (${media.mime}, ${formatBytes(media.size)}). No vision key answered, so I can only report its metadata — the file is stored and ready to forward to Discord.`
          : `Video "${media.fileName}" (${media.mime}, ${formatBytes(media.size)}). No vision key answered for the decoded frame; the file is stored and ready to forward to Discord.`,
        engine: "metadata",
      };
    }
    return {
      analysis: `${isImage ? "Image" : "Video"} "${media.fileName}" (${media.mime}, ${formatBytes(media.size)}). The preview was too large or unavailable to inspect directly; the original is stored and ready to forward to Discord.`,
      engine: "metadata",
    };
  }

  const textual = TEXTUAL_MIME.test(media.mime) || TEXTUAL_EXT.test(media.fileName);
  const blob = await ctx.storage.get(media.storageId);
  if (textual && blob && blob.size > 0) {
    const text = new TextDecoder()
      .decode(new Uint8Array(await blob.slice(0, TEXT_EXTRACT_CHARS * 2).arrayBuffer()))
      .slice(0, TEXT_EXTRACT_CHARS)
      .trim();
    if (text) {
      const answer = await poolReadMedia(
        ctx,
        `Summarise this document "${media.fileName}" (${media.mime}, ${formatBytes(media.size)}) for the Dungeon Master. Cover its purpose, key points and any numbers or names that matter.\n\n---\n${text}`,
        null,
      );
      const excerpt = text.length > 600 ? `${text.slice(0, 600)}…` : text;
      return {
        analysis: answer.text
          ? `${answer.text}\n\nExcerpt: ${excerpt}`
          : `Text extracted from "${media.fileName}" (${formatBytes(media.size)}):\n${excerpt}`,
        engine: answer.text ? answer.engine : "text-extract",
      };
    }
  }

  return {
    analysis: `File "${media.fileName}" (${media.mime || "unknown type"}, ${formatBytes(media.size)}). I can read its metadata but not its binary content; the original is stored and ready to forward to Discord.`,
    engine: "metadata",
  };
}

/** Read/inspect one upload without posting anything. */
export const inspectMedia = action({
  args: { mediaId: v.string() },
  handler: async (ctx, { mediaId }) => {
    const owner = await ctx.runQuery(internal.vecna.ownerCheckInternal, {});
    if (!owner.isOwner || !owner.userId) {
      throw new ConvexError("Only the Dungeon Master can inspect files in Vecna.");
    }
    const media = (await ctx.runQuery(internal.vecnaConsole.mediaByIdInternal, {
      mediaId,
    })) as MediaDoc | null;
    if (!media || media.ownerId !== owner.userId) {
      throw new ConvexError("That upload is not available to this account.");
    }
    const result = await analyzeMediaCore(ctx, media);
    await ctx.runMutation(internal.vecnaConsole.saveMediaAnalysisInternal, {
      mediaId,
      analysis: result.analysis,
      engine: result.engine,
    });
    return { analysis: result.analysis, engine: result.engine };
  },
});

/**
 * Post text and/or the original bytes to the Vecna channel.
 *
 * The bot token is preferred (it can attach files up to 25 MB and returns the
 * message id); the channel webhook is the fallback and carries the same file.
 */
async function postToVecnaChannel(
  ctx: ActionCtx,
  options: {
    content: string;
    storageId?: Id<"_storage">;
    fileName?: string;
    mime?: string;
  },
): Promise<{ ok: boolean; message: string; messageId: string | null; channelId: string }> {
  const config = (await ctx.runQuery(internal.discordBridge.readConfigInternal, {})) as {
    botToken: string;
    channelId: string;
  };
  const content = options.content.trim().slice(0, 1900);
  if (!content && !options.storageId) {
    return {
      ok: false,
      message: "There was nothing to post.",
      messageId: null,
      channelId: config.channelId,
    };
  }

  let file: Blob | null = null;
  if (options.storageId) {
    const stored = await ctx.storage.get(options.storageId);
    if (!stored) {
      return {
        ok: false,
        message: "That upload is no longer in storage. Attach it again.",
        messageId: null,
        channelId: config.channelId,
      };
    }
    if (stored.size > DISCORD_FILE_LIMIT) {
      return {
        ok: false,
        message: `That file is ${formatBytes(stored.size)}; Discord accepts up to ${formatBytes(DISCORD_FILE_LIMIT)} in one message.`,
        messageId: null,
        channelId: config.channelId,
      };
    }
    const type = options.mime || stored.type || "application/octet-stream";
    file = new Blob([await stored.arrayBuffer()], { type });
  }

  const botUrl = `https://discord.com/api/v10/channels/${config.channelId}/messages`;
  const webhookUrl = `${VECNA_DISCORD_WEBHOOK_URL}?wait=true`;
  const useBot = config.botToken.length > 0;

  let response: Response;
  try {
    if (file) {
      const form = new FormData();
      form.append("payload_json", JSON.stringify({ content, allowed_mentions: { parse: [] } }));
      form.append("files[0]", file, options.fileName || "attachment");
      response = await fetch(useBot ? botUrl : webhookUrl, {
        method: "POST",
        headers: useBot ? { Authorization: `Bot ${config.botToken}` } : undefined,
        body: form,
      });
    } else {
      response = await fetch(useBot ? botUrl : webhookUrl, {
        method: "POST",
        headers: {
          ...(useBot ? { Authorization: `Bot ${config.botToken}` } : {}),
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ content, allowed_mentions: { parse: [] } }),
      });
    }
  } catch (error) {
    return {
      ok: false,
      message:
        error instanceof Error
          ? `Discord could not be reached (${error.message.slice(0, 120)}).`
          : "Discord could not be reached from the server.",
      messageId: null,
      channelId: config.channelId,
    };
  }

  if (!response.ok) {
    const detail = (await response.text().catch(() => "")).replace(/\s+/g, " ").slice(0, 160);
    const friendly =
      response.status === 401
        ? "Discord refused the bot token (401). Regenerate it in the Developer Portal."
        : response.status === 403
          ? "The bot cannot post in this channel (403). Give it Send Messages + Attach Files."
          : response.status === 404
            ? "Discord says the channel does not exist (404). Check DISCORD_CHANNEL_ID."
            : `Discord answered HTTP ${response.status}${detail ? ` — ${detail}` : "."}`;
    return { ok: false, message: friendly, messageId: null, channelId: config.channelId };
  }

  const body = (await response.json().catch(() => null)) as { id?: string } | null;
  return {
    ok: true,
    message: file ? "File and message posted to Discord." : "Message posted to Discord.",
    messageId: body?.id ?? null,
    channelId: config.channelId,
  };
}

/** Forward one stored upload (and an optional caption) to the Vecna channel. */
export const forwardMedia = action({
  args: { mediaId: v.string(), text: v.optional(v.string()) },
  handler: async (ctx, { mediaId, text }) => {
    const owner = await ctx.runQuery(internal.vecna.ownerCheckInternal, {});
    if (!owner.isOwner || !owner.userId) {
      throw new ConvexError("Only the Dungeon Master can send files to Discord.");
    }
    const media = (await ctx.runQuery(internal.vecnaConsole.mediaByIdInternal, {
      mediaId,
    })) as MediaDoc | null;
    if (!media || media.ownerId !== owner.userId) {
      throw new ConvexError("That upload is not available to this account.");
    }

    const caption =
      (text ?? "").trim() ||
      `📎 **${media.fileName}** — sent by the Dungeon Master from The Archive.`;
    const delivery = await postToVecnaChannel(ctx, {
      content: caption,
      storageId: media.storageId,
      fileName: media.fileName,
      mime: media.mime,
    });
    if (!delivery.ok) throw new ConvexError(delivery.message);

    await ctx.runMutation(internal.vecnaConsole.markMediaForwardedInternal, { mediaId });
    await ctx.runMutation(internal.vecna.appendChatInternal, {
      role: "vecna",
      text: `Sent **${media.fileName}** to the Vecna Discord channel.`,
      source: "app",
    });
    return { ok: true, message: delivery.message, messageId: delivery.messageId };
  },
});

/** Detect "put this in Discord" intent without a second model round-trip. */
function wantsDiscordDispatch(text: string): boolean {
  return (
    /\b(send|post|forward|publish|share|drop|upload)\b/i.test(text) &&
    /\b(discord|channel|vecna channel)\b/i.test(text)
  );
}

/** Explicit return type: the `internal` api type includes this action itself. */
type ConsoleReply = {
  reply: string;
  analysis: string | null;
  engine: ChatEngine;
  forwarded: boolean;
  delivered: boolean;
  forwardMessage: string | null;
  mediaId: string | null;
  lastError: string | null;
};

/**
 * One console turn: optional media analysis, a conversational reply, the
 * shared thread, and Discord dispatch when the Dungeon Master asked for it.
 */
export const consoleChat = action({
  args: { text: v.string(), mediaId: v.optional(v.string()) },
  handler: async (ctx, { text, mediaId }): Promise<ConsoleReply> => {
    const owner = await ctx.runQuery(internal.vecna.ownerCheckInternal, {});
    if (!owner.isOwner || !owner.userId) {
      throw new ConvexError(
        "Vecna's console is exclusive to the Dungeon Master account.",
      );
    }

    const clean = String(text ?? "").trim().slice(0, MAX_CHAT_CHARS);
    const media: MediaDoc | null = mediaId
      ? ((await ctx.runQuery(internal.vecnaConsole.mediaByIdInternal, {
          mediaId,
        })) as MediaDoc | null)
      : null;

    if (!clean && !media) throw new ConvexError("Type a message or attach a file first.");
    if (media && media.ownerId !== owner.userId) {
      throw new ConvexError("That upload is not available to this account.");
    }

    let analysis = media?.analysis?.trim() ?? "";
    let engine: ChatEngine = "blocked";
    let attempts = 0;
    let lastError: string | null = null;

    if (media && !analysis) {
      const read = await analyzeMediaCore(ctx, media);
      analysis = read.analysis;
      await ctx.runMutation(internal.vecnaConsole.saveMediaAnalysisInternal, {
        mediaId: media._id,
        analysis: read.analysis,
        engine: read.engine,
      });
    }

    const history = (await ctx.runQuery(internal.vecna.recentChatInternal, {
      limit: CONSOLE_HISTORY_TURNS,
    })) as Array<{ role: string; text: string }>;

    await ctx.runMutation(internal.vecna.appendChatInternal, {
      role: "owner",
      text: clean || `📎 ${media?.fileName ?? "attachment"}`,
      source: "app",
      ...(media
        ? {
            media: {
              mediaId: media._id,
              fileName: media.fileName,
              mime: media.mime,
              kind: media.kind,
              size: media.size,
              ...(analysis ? { analysis } : {}),
            },
          }
        : {}),
    });

    const forModel = media
      ? `${clean || `I attached ${media.fileName}.`}\n\n[Attached ${media.kind}: ${media.fileName} · ${media.mime} · ${formatBytes(media.size)}]\n[Vecna's inspection: ${analysis}]`
      : clean;

    const answer = await conversationalReply(ctx, forModel, history);
    let reply = answer.reply;
    engine = answer.engine;
    attempts = answer.attempts;
    lastError = answer.lastError;

    if (media && analysis && engine !== "openrouter") {
      reply = `**${media.fileName}**\n${analysis}`;
    }
    if (!reply) reply = "I read you. Attach a file or ask for a status report.";

    let forwarded = false;
    let delivered = false;
    let forwardMessage: string | null = null;

    if (media && wantsDiscordDispatch(clean)) {
      const caption = clean
        ? `${clean}\n\n📎 ${media.fileName} — from the Dungeon Master.`
        : `📎 **${media.fileName}** — sent by the Dungeon Master from The Archive.`;
      const delivery = await postToVecnaChannel(ctx, {
        content: caption,
        storageId: media.storageId,
        fileName: media.fileName,
        mime: media.mime,
      });
      forwarded = delivery.ok;
      delivered = delivery.ok;
      forwardMessage = delivery.message;
      if (delivery.ok) {
        await ctx.runMutation(internal.vecnaConsole.markMediaForwardedInternal, {
          mediaId: media._id,
        });
        reply = `${reply}\n\n✅ ${delivery.message}`;
      } else {
        reply = `${reply}\n\n⚠️ ${delivery.message}`;
      }
    } else {
      const mirrored = await sendDiscord(
        "💬 **Vecna — The Grid**",
        [
          {
            title: "Dungeon Master",
            description: (clean || `📎 ${media?.fileName ?? "attachment"}`).slice(0, 900),
            color: 0xef4444,
            timestamp: new Date().toISOString(),
          },
          {
            title: "Vecna",
            description: reply.slice(0, 1600),
            color: 0x7f1d1d,
            footer: {
              text:
                engine === "openrouter"
                  ? `Vecna · OpenRouter · ${attempts} attempt${attempts === 1 ? "" : "s"}`
                  : media
                    ? "Vecna · media inspection"
                    : "Vecna · deterministic standby (no model reply)",
            },
          },
        ],
      ).catch(() => ({ ok: false, message: "" }));
      delivered = mirrored.ok;
    }

    await ctx.runMutation(internal.vecna.appendChatInternal, {
      role: "vecna",
      text: reply.slice(0, 4000),
      source: "app",
    });

    return {
      reply,
      analysis: analysis || null,
      engine,
      forwarded,
      delivered,
      forwardMessage,
      mediaId: media?._id ?? null,
      lastError,
    };
  },
});
