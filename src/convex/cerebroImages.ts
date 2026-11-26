import { getAuthUserId } from "@convex-dev/auth/server";
import { ConvexError, v } from "convex/values";
import { action } from "./_generated/server";
import { internal } from "./_generated/api";
import { keyCandidates } from "./aiKeys";
import { resolveProviderKey, sanitizeKey } from "./aiProviders";
import { resolveEndpoint } from "./apiHandler";

/**
 * Cerebro Studio's generative image transport.
 *
 * The studio's AI suite (image generation, storyboard → video, outpainting
 * plates) needs a real image endpoint. It runs through **OpenRouter's Images
 * API only** — `POST https://openrouter.ai/api/v1/images` — and never touches a
 * Google credential: the same `cerebro` key a member saves in API Integrations
 * is the one billed here.
 *
 * Why an action and not a browser call: the key must never reach the client.
 * The action resolves the caller's own key first, then the deployment key, then
 * the Dungeon Master's saved fallback — the exact order every other assistant
 * uses — and only ever returns a storage URL for the finished image.
 *
 * Images are written to Convex storage rather than returned as base64: a
 * 1024×1024 PNG is ~2 MB once encoded, which is too large for a function return
 * value and pointless to re-send on every render.
 */

/** Image-output models reachable through OpenRouter's Images API. */
export const CEREBRO_IMAGE_MODELS = [
  "google/gemini-2.5-flash-image",
  "google/gemini-3.1-flash-image",
  "openai/gpt-image-1",
] as const;

const IMAGE_ENDPOINT = resolveEndpoint("openrouterImages");
const MAX_PROMPT_CHARS = 2000;

/** 8 images per 10 minutes per member — image calls cost real money. */
const IMAGE_LIMIT = 8;
const IMAGE_WINDOW_MS = 10 * 60 * 1000;

const ASPECTS = ["1:1", "4:3", "3:4", "16:9", "9:16", "3:2", "2:3", "21:9"] as const;

interface ImageApiResponse {
  data?: { b64_json?: string; url?: string; media_type?: string }[];
  error?: { message?: string };
}

function decodeBase64(value: string): Uint8Array {
  const binary = atob(value);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

function friendlyFailure(status: number): string {
  if (status === 401 || status === 403) {
    return "OpenRouter rejected the Cerebro key. Add or replace your key in API Integrations → My AI keys.";
  }
  if (status === 402) {
    return "The OpenRouter account behind this key is out of credit. Top it up or use a different key.";
  }
  if (status === 429) {
    return "OpenRouter is rate limiting image generation right now. Try again in a moment.";
  }
  if (status === 400 || status === 422) {
    return "OpenRouter could not use that prompt or model. Try a shorter, more visual prompt.";
  }
  return `OpenRouter could not generate that image (HTTP ${status}). Try again.`;
}

export const generate = action({
  args: {
    prompt: v.string(),
    aspect: v.optional(v.string()),
    model: v.optional(v.string()),
  },
  handler: async (
    ctx,
    { prompt, aspect, model },
  ): Promise<{ url: string; storageId: string; model: string }> => {
    const userId = await getAuthUserId(ctx);
    if (!userId) throw new ConvexError("Sign in to use Cerebro AI image generation.");

    const cleanPrompt = prompt.trim().slice(0, MAX_PROMPT_CHARS);
    if (cleanPrompt.length < 4) {
      throw new ConvexError("Describe the image you want in a few words first.");
    }
    const chosenAspect = (ASPECTS as readonly string[]).includes(aspect ?? "")
      ? (aspect as string)
      : "16:9";
    const chosenModel = (CEREBRO_IMAGE_MODELS as readonly string[]).includes(model ?? "")
      ? (model as string)
      : CEREBRO_IMAGE_MODELS[0];

    const budget = await ctx.runMutation(internal.rateLimit.consume, {
      key: `cerebro-image:${userId}`,
      limit: IMAGE_LIMIT,
      windowMs: IMAGE_WINDOW_MS,
    });
    if (!budget.allowed) {
      throw new ConvexError(
        "Image generation is cooling down. Try again in a few minutes.",
      );
    }

    const personal = await ctx.runQuery(internal.aiUserKeys.keysForUser, {
      subject: String(userId),
    });
    const master = await ctx.runQuery(internal.masterApiKey.readSystemKey, {});
    const keys = keyCandidates(
      resolveProviderKey("cerebro"),
      master ? sanitizeKey(master) : null,
      personal.cerebro,
    );
    if (keys.length === 0) {
      throw new ConvexError(
        "No OpenRouter key is available. Paste your own OpenRouter key in API Integrations → My AI keys to generate images.",
      );
    }

    let lastStatus = 0;
    for (const candidate of keys) {
      let response: Response;
      try {
        response = await fetch(IMAGE_ENDPOINT, {
          method: "POST",
          headers: {
            Authorization: `Bearer ${candidate.key}`,
            "Content-Type": "application/json",
            "HTTP-Referer": "https://thearchiveapp.vercel.app",
            "X-Title": "The Archive — Cerebro Studio",
          },
          body: JSON.stringify({
            model: chosenModel,
            prompt: cleanPrompt,
            aspect_ratio: chosenAspect,
            n: 1,
          }),
        });
      } catch (error) {
        console.error(
          "[cerebro-images] transport failed:",
          error instanceof Error ? error.message : String(error),
        );
        throw new ConvexError("Could not reach OpenRouter. Check the connection and try again.");
      }

      if (!response.ok) {
        lastStatus = response.status;
        let detail = "";
        try {
          detail = (await response.text()).slice(0, 300);
        } catch {
          /* no body */
        }
        console.error(
          `[cerebro-images] OpenRouter ${response.status} (key source ${candidate.source}): ${detail}`,
        );
        continue;
      }

      const payload = (await response.json()) as ImageApiResponse;
      const first = payload.data?.[0];
      let bytes: Uint8Array;
      let mime = first?.media_type ?? "image/png";

      if (first?.b64_json) {
        bytes = decodeBase64(first.b64_json);
      } else if (first?.url) {
        const remote = await fetch(first.url);
        if (!remote.ok) {
          lastStatus = remote.status;
          continue;
        }
        mime = remote.headers.get("Content-Type") ?? mime;
        bytes = new Uint8Array(await remote.arrayBuffer());
      } else {
        throw new ConvexError(
          "OpenRouter returned no image for that prompt. Try describing the scene differently.",
        );
      }

      const body = bytes.buffer.slice(
        bytes.byteOffset,
        bytes.byteOffset + bytes.byteLength,
      ) as ArrayBuffer;
      const storageId = await ctx.storage.store(new Blob([body], { type: mime }));
      const url = await ctx.storage.getUrl(storageId);
      if (!url) {
        throw new ConvexError("The generated image could not be stored. Try again.");
      }
      return { url, storageId, model: chosenModel };
    }

    throw new ConvexError(friendlyFailure(lastStatus));
  },
});
