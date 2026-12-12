import { getAuthUserId } from "@convex-dev/auth/server";
import { ConvexError, v } from "convex/values";
import { internal } from "./_generated/api";
import { action, type ActionCtx } from "./_generated/server";
import { aiFailureMessage } from "./aiKeys";
import { looksLikeKeyRejection, sanitizeKey } from "./aiProviders";
import { modelsForOption, openRouterKeysForOption } from "./aiHandlerConfig";
import { resolveEndpoint } from "./apiHandler";
import type { ApiHandlerConfig } from "../lib/api-handler-meta";

/**
 * ARCHIVE GRAMMAR & EMOTION FIXER — server half.
 *
 * A dedicated messaging utility, never a keystroke listener: the DM composer
 * sends the drafted text here only when the member presses the fixer button.
 *
 * What it does
 * ------------
 * The model is asked to read the draft's emotion, tone and context first, then
 * rewrite it into clean, natural English — fixing grammar, spelling and
 * phrasing while preserving the author's meaning, voice, names, @tags, links,
 * numbers and code. The result comes back as strict JSON so the UI can show the
 * rewrite *and* the detected emotion/tone plus a short list of what changed.
 *
 * Credential resolution (secure key management)
 * ---------------------------------------------
 * Keys never leave this action and are never returned to a client. Candidates,
 * in order:
 *
 *   1. `GRAMMAR_FIXER_OPENROUTER_KEY` — a dedicated deployment env var;
 *   2. the Dungeon Master's dedicated saved key (`masterApiKey`), an in-app
 *      override that needs no deployment access;
 *   3. `OPENROUTER_API_KEY` (or `ARCHIVE_AI_OPENROUTER_KEY`) — the app's
 *      existing OpenRouter key, so the fixer works out of the box;
 *   4. the Dungeon Master's existing saved system OpenRouter key.
 *
 * Duplicate values collapse, so one credential is never billed twice. The
 * dedicated key is tried first while the system key stays as a fallback: a
 * fixer that dies on one revoked credential is worse than one that quietly
 * uses the working key.
 *
 * Safety
 * ------
 *   - a session is required (guest sessions count, they are rate-limited);
 *   - input is capped before it reaches the provider;
 *   - a per-user fixed-window limiter protects the owner's credits;
 *   - only a short status is surfaced from provider errors, never a body that
 *     could reflect request headers;
 *   - every failure path throws `ConvexError` with an actionable sentence.
 */

const MAX_TEXT_CHARS = 2000;
const MAX_CONTEXT_CHARS = 160;
const MAX_NOTES = 6;
const OPENROUTER_URL = resolveEndpoint("openrouter");

/** Requests allowed per member per window (fail-open limiter). */
const RATE_LIMIT = 20;
const RATE_WINDOW_MS = 60_000;

/** Model order: a pinned slug first, then widely available fallbacks. */
function modelCandidates(): string[] {
  const pinned = (process.env.GRAMMAR_FIXER_MODEL ?? "").trim();
  return [
    ...(pinned ? [pinned] : []),
    "openai/gpt-4o-mini",
    "anthropic/claude-3.5-haiku",
    "meta-llama/llama-3.3-70b-instruct",
  ];
}

export type FixMode = "auto" | "grammar" | "emotion";

/**
 * The fixer has three explicit jobs, chosen by the member:
 *
 *   • `grammar`  — correct grammar, spelling, punctuation and clarity only.
 *   • `emotion`  — adjust tone, warmth and expression only.
 *   • `auto`     — the original combined pass (read the emotion, then fix both).
 *
 * Keeping the jobs separate matters: a member who only wants typos fixed must
 * not have their tone rewritten, and someone asking for warmth must not get a
 * different message. Every mode keeps the same strict-JSON contract so the UI
 * can show the rewrite, the detected emotion and what changed.
 */
function systemPromptFor(mode: FixMode): string {
  const task =
    mode === "grammar"
      ? "Correct only the grammar, spelling, punctuation and sentence clarity " +
        "of the draft. Keep the author's tone, emotion and voice exactly as " +
        "written; do not make it warmer, colder or more formal."
      : mode === "emotion"
        ? "Adjust only the tone and emotional expression of the draft so it " +
          "reads clearly and naturally. Preserve the author's meaning and intent; " +
          "do not fix unrelated spelling unless it blocks understanding."
        : "First read the draft's emotion, tone and context, then rewrite it " +
          "into clean, natural, grammatically correct English while keeping " +
          "its emotional intent.";

  return (
    "You are the Grammar and Emotion Fixer inside The Archive, a private " +
    "messaging app. A member pasted a draft direct message.\n\n" +
    `Task: ${task}\n\n` +
    "Rules:\n" +
    "- Preserve the author's meaning, intent, level of formality and personal " +
    "voice. Do not add new information, opinions, promises or questions.\n" +
    "- Prefer plain, natural English over fancy vocabulary.\n" +
    "- Keep it chat-sized: roughly the same length as the draft.\n" +
    "- Never change @tags, names, links, email addresses, numbers, emoji, code, " +
    "quoted text, or PINs.\n" +
    "- If the draft already satisfies the task, return it unchanged (changed=false).\n" +
    "- Do not wrap the result in quotation marks or add a preamble.\n\n" +
    "Reply with STRICT JSON only, exactly this shape:\n" +
    '{"text":"the rewritten message","emotion":"one word","tone":"two or ' +
    'three words","changed":true,"notes":["short change","short change"]}\n' +
    '"notes" may be empty. Never include the original text in "notes".'
  );
}

interface KeyCandidate {
  key: string;
  source: "dedicated" | "system";
  /** Present when the credential came from the Master Owner API pool. */
  keyId?: string;
  option?: "cerebro" | "system";
}

function readEnvKey(name: string): string | null {
  const raw = process.env[name];
  if (typeof raw !== "string") return null;
  const clean = sanitizeKey(raw);
  return clean.length > 0 ? clean : null;
}

/** Ordered, de-duplicated credentials this request may use. */
async function resolveKeys(ctx: ActionCtx): Promise<KeyCandidate[]> {
  // Seed the shared pool on first use, then route the fixer through it. The
  // Cerebro Helper option is the fixer's own bucket; System-Wide AI follows.
  await ctx
    .runMutation(internal.aiPool.ensureSeeded, {})
    .catch(() => undefined);
  const handlerConfig = await ctx
    .runQuery(internal.aiApiHandler.readHandlerConfigInternal, {})
    .catch(() => null);

  const masterDedicated = await ctx
    .runQuery(internal.masterApiKey.readGrammarFixerKey, {})
    .catch(() => null);
  const masterSystem = await ctx
    .runQuery(internal.masterApiKey.readSystemKey, {})
    .catch(() => null);

  const candidates: KeyCandidate[] = [];
  const seen = new Set<string>();
  const push = (
    raw: string | null,
    source: KeyCandidate["source"],
    extra: { keyId?: string; option?: KeyCandidate["option"] } = {},
  ) => {
    if (!raw) return;
    const key = sanitizeKey(raw);
    if (!key || seen.has(key)) return;
    seen.add(key);
    candidates.push({ key, source, ...extra });
  };

  // Pool first: the Master Owner's credentials are the system-wide defaults.
  if (handlerConfig) {
    for (const option of ["cerebro", "system"] as const) {
      for (const entry of openRouterKeysForOption(option, handlerConfig[option])) {
        push(entry.key, "system", {
          ...(entry.keyId ? { keyId: entry.keyId } : {}),
          option,
        });
      }
    }
  }

  push(readEnvKey("GRAMMAR_FIXER_OPENROUTER_KEY"), "dedicated");
  push(masterDedicated ? sanitizeKey(masterDedicated) : null, "dedicated");
  push(
    readEnvKey("OPENROUTER_API_KEY") ??
      readEnvKey("ARCHIVE_AI_OPENROUTER_KEY"),
    "system",
  );
  push(masterSystem ? sanitizeKey(masterSystem) : null, "system");

  return candidates;
}

interface ParsedFix {
  text: string;
  emotion: string;
  tone: string;
  changed: boolean;
  notes: string[];
}

/** Remove ```json fences and any text outside the first JSON object. */
function extractJsonObject(raw: string): string | null {
  const cleaned = raw
    .replace(/^\s*```(?:json)?/i, "")
    .replace(/```\s*$/i, "")
    .trim();
  const start = cleaned.indexOf("{");
  const end = cleaned.lastIndexOf("}");
  if (start === -1 || end <= start) return null;
  return cleaned.slice(start, end + 1);
}

function shortString(value: unknown, max: number): string {
  if (typeof value !== "string") return "";
  return value.trim().slice(0, max);
}

/**
 * Turn the model's reply into a validated result.
 *
 * A model that ignores the JSON instruction still gets a usable answer: the
 * plain reply becomes the rewritten text, with neutral emotion/tone metadata.
 * A fixer that throws away a perfectly good rewrite because the wrapper was
 * malformed would be a worse tool.
 */
function parseFix(raw: string): ParsedFix {
  const original = raw.trim().replace(/^["']|["']$/g, "");
  const json = extractJsonObject(raw);

  if (json) {
    try {
      const data = JSON.parse(json) as Record<string, unknown>;
      const text = shortString(data.text, MAX_TEXT_CHARS * 2)
        .replace(/^["']|["']$/g, "")
        .trim();
      if (text) {
        const notesRaw = Array.isArray(data.notes) ? data.notes : [];
        const notes = notesRaw
          .map((note) => shortString(note, 140))
          .filter((note) => note.length > 0)
          .slice(0, MAX_NOTES);
        return {
          text,
          emotion: shortString(data.emotion, 40) || "neutral",
          tone: shortString(data.tone, 60) || "conversational",
          changed: typeof data.changed === "boolean" ? data.changed : true,
          notes,
        };
      }
    } catch {
      /* fall through to the plain-text answer */
    }
  }

  return {
    text: original.slice(0, MAX_TEXT_CHARS * 2),
    emotion: "neutral",
    tone: "conversational",
    changed: true,
    notes: [],
  };
}

interface FixReply {
  text: string;
  emotion: string;
  tone: string;
  changed: boolean;
  notes: string[];
  model: string;
  keySource: KeyCandidate["source"];
  mode: FixMode;
}

export const fixMessage = action({
  args: {
    text: v.string(),
    /** What the draft is for, e.g. "direct message to @neo". Never required. */
    context: v.optional(v.string()),
    /** Which job to run. Defaults to the combined pass. */
    mode: v.optional(
      v.union(v.literal("auto"), v.literal("grammar"), v.literal("emotion")),
    ),
  },
  handler: async (ctx, { text, context, mode }): Promise<FixReply> => {
    const userId = await getAuthUserId(ctx);
    if (!userId) {
      throw new ConvexError("Sign in to use the Grammar & Emotion Fixer.");
    }

    const draft = text.trim();
    if (!draft) throw new ConvexError("Type or paste a message first.");
    if (draft.length > MAX_TEXT_CHARS) {
      throw new ConvexError(
        `That message is too long for the fixer (max ${MAX_TEXT_CHARS} characters).`,
      );
    }

    // Fixed-window limiter: a fixer button is one click per draft, so this only
    // ever stops a scripted loop spending the owner's credits.
    const limit = await ctx.runMutation(internal.rateLimit.consume, {
      key: `grammar-fixer:${userId}`,
      limit: RATE_LIMIT,
      windowMs: RATE_WINDOW_MS,
    });
    if (!limit.allowed) {
      const wait = Math.max(1, Math.ceil(limit.retryAfterMs / 1000));
      throw new ConvexError(
        `The Grammar & Emotion Fixer is rate limited. Try again in ${wait}s.`,
      );
    }

    const seenContext = (context ?? "").trim().slice(0, MAX_CONTEXT_CHARS);
    const fixMode: FixMode = mode ?? "auto";
    const systemPrompt = systemPromptFor(fixMode);
    const keys = await resolveKeys(ctx);
    if (keys.length === 0) {
      throw new ConvexError(
        "No AI key is configured for the Grammar & Emotion Fixer yet. The " +
          "Dungeon Master can save a dedicated key in Settings → Owner " +
          "Controls, or bind GRAMMAR_FIXER_OPENROUTER_KEY / " +
          "OPENROUTER_API_KEY on the deployment.",
      );
    }

    // Pool models first, then the shipped candidates. `modelCandidates()` is
    // still appended, so a renamed slug never takes the fixer offline.
    const handlerConfig = (await ctx
      .runQuery(internal.aiApiHandler.readHandlerConfigInternal, {})
      .catch(() => null)) as ApiHandlerConfig | null;
    const poolModels: string[] = handlerConfig
      ? [
          ...modelsForOption("cerebro", handlerConfig.cerebro),
          ...modelsForOption("system", handlerConfig.system),
        ]
      : [];
    const models: string[] = [
      ...new Set<string>([...poolModels, ...modelCandidates()]),
    ];
    const prompt =
      (seenContext ? `Context: ${seenContext}\n\n` : "") +
      `Draft message:\n"""\n${draft}\n"""`;

    let lastStatus = 0;
    let lastSource: KeyCandidate["source"] = "system";
    let attempts = 0;

    for (const candidate of keys) {
      for (const model of models) {
        attempts += 1;
        let response: Response;
        try {
          response = await fetch(OPENROUTER_URL, {
            method: "POST",
            headers: {
              Authorization: `Bearer ${candidate.key}`,
              "Content-Type": "application/json",
              // OpenRouter attribution headers (no credentials, just the app
              // name) so spend is identifiable in the provider dashboard.
              "HTTP-Referer": "https://thearchiveapp.vercel.app",
              "X-Title": "The Archive — Grammar & Emotion Fixer",
            },
            body: JSON.stringify({
              model,
              temperature: 0.2,
              messages: [
                { role: "system", content: systemPrompt },
                { role: "user", content: prompt },
              ],
            }),
          });
        } catch {
          throw new ConvexError(
            "Could not reach the AI provider. Check the connection and try again.",
          );
        }

        if (!response.ok) {
          lastStatus = response.status;
          lastSource = candidate.source;
          const detail = await response
            .text()
            .catch(() => "")
            .then((body) => body.slice(0, 600));
          // Report the outcome to the API Handler so a rejected pool key is
          // marked and the rotation cursor moves on automatically.
          if (candidate.keyId && candidate.option) {
            await ctx
              .runMutation(internal.aiApiHandler.markKeyResult, {
                option: candidate.option,
                keyId: candidate.keyId,
                ok: false,
                status: response.status,
                error: detail.slice(0, 180),
              })
              .catch(() => undefined);
          }
          // A rejected credential would refuse every model, so retire this key
          // instead of burning one request per model on it.
          if (looksLikeKeyRejection(response.status, detail)) break;
          if (response.status === 402) break;
          continue;
        }

        let data: {
          choices?: { message?: { content?: string } }[];
          error?: { message?: string };
        };
        try {
          data = (await response.json()) as typeof data;
        } catch {
          lastStatus = response.status;
          continue;
        }

        const reply = data.choices?.[0]?.message?.content?.trim();
        if (reply) {
          if (candidate.keyId && candidate.option) {
            await ctx
              .runMutation(internal.aiApiHandler.markKeyResult, {
                option: candidate.option,
                keyId: candidate.keyId,
                ok: true,
              })
              .catch(() => undefined);
          }
          const parsed = parseFix(reply);
          if (parsed.text) {
            return {
              ...parsed,
              changed: parsed.changed && parsed.text.trim() !== draft,
              model,
              keySource: candidate.source,
              mode: fixMode,
            };
          }
        }
        if (data.error?.message) lastStatus = 502;
      }
    }

    throw new ConvexError(
      aiFailureMessage(lastStatus, attempts, models.length, {
        personal: false,
      }) + ` (${lastSource === "dedicated" ? "dedicated fixer key" : "system key"})`,
    );
  },
});
