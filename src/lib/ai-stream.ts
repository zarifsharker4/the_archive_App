import { CONVEX_HTTP_URL } from "./convex-url";

/**
 * Client half of the AI Studio streaming bridge.
 *
 * The model call itself happens in `src/convex/aiStudio.ts`; this module only
 * opens the SSE connection and hands each token to its caller as it arrives, so
 * a long generation renders progressively instead of blocking on one promise.
 *
 * Nothing here ever sees an API key — the deployment holds them, and the
 * request is authorised with the caller's Convex identity token.
 */

export type AiProvider =
  | "cerebro"
  | "gemini"
  | "archive"
  | "henderson"
  | "harrington";

/**
 * One attachment sent alongside a prompt.
 *
 * Images travel as a data URL because the provider's chat-completions surface
 * accepts `image_url` content parts; text files are inlined by the caller into
 * the prompt itself. Nothing is uploaded to the deployment.
 */
export interface AiAttachment {
  name: string;
  mime: string;
  /** `data:image/…;base64,…` for images. */
  dataUrl?: string;
  /** Decoded text for text/source attachments. */
  text?: string;
}

export interface StreamAiOptions {
  provider: AiProvider;
  prompt: string;
  /** Overrides the provider's default persona. */
  system?: string;
  /** Images/text the model should analyse with the prompt. */
  attachments?: AiAttachment[];
  /** Convex identity JWT (`useAuthToken()`), or null when signed out. */
  token: string | null;
  signal?: AbortSignal;
  /** Called for every token chunk with the chunk and the reply so far. */
  onDelta?: (delta: string, full: string) => void;
}

/** A single parsed SSE frame from the server. */
interface StreamEvent {
  delta?: string;
  done?: boolean;
  text?: string;
  error?: string;
  /**
   * The server recovered a broken stream with a buffered retry. The text is the
   * whole reply, so any partial tokens already rendered are replaced.
   */
  reset?: boolean;
}

export const AI_STREAM_ENDPOINT = `${CONVEX_HTTP_URL}/ai/stream`;

/**
 * Stream a completion and resolve with the full text.
 *
 * Resolves with whatever arrived even if the stream is cut short, and rejects
 * only when the assistant reported an error and produced nothing — a partial
 * answer is more useful to a writer than an exception.
 */
export async function streamAi(options: StreamAiOptions): Promise<string> {
  const { provider, prompt, system, token, signal, onDelta } = options;
  const attachments = (options.attachments ?? [])
    .filter((attachment) => Boolean(attachment.dataUrl))
    .slice(0, 6)
    .map((attachment) => ({
      name: attachment.name.slice(0, 120),
      mime: attachment.mime,
      dataUrl: attachment.dataUrl as string,
    }));

  if (!token) {
    throw new Error("Sign in to use AI Studio.");
  }

  let response: Response;
  try {
    response = await fetch(AI_STREAM_ENDPOINT, {
      method: "POST",
      signal,
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        provider,
        prompt,
        system,
        ...(attachments.length > 0 ? { attachments } : {}),
      }),
    });
  } catch (error) {
    if (signal?.aborted) return "";
    throw new Error(
      error instanceof Error
        ? `Could not reach the AI service: ${error.message}`
        : "Could not reach the AI service.",
    );
  }

  if (!response.ok) {
    // The endpoint answers non-stream errors with JSON `{ error }`.
    const message = await readErrorMessage(response);
    throw new Error(message);
  }

  if (!response.body) {
    throw new Error("The AI service returned no stream.");
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let full = "";
  let failure: string | null = null;

  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });

      // Frames are separated by a blank line; anything after the last one is a
      // partial frame and stays buffered until its remainder arrives.
      const frames = buffer.split("\n\n");
      buffer = frames.pop() ?? "";

      for (const frame of frames) {
        const event = parseFrame(frame);
        if (!event) continue;

        if (event.error) {
          failure = event.error;
          continue;
        }
        if (typeof event.delta === "string" && event.delta.length > 0) {
          full += event.delta;
          onDelta?.(event.delta, full);
        }
        if (event.done && typeof event.text === "string") {
          // The server's authoritative text wins over our accumulation, in
          // case a frame was dropped in transit or a broken stream was
          // recovered by a buffered retry.
          if (event.reset || event.text.length !== full.length) {
            full = event.text;
            onDelta?.("", full);
          }
        }
      }
    }
  } finally {
    reader.releaseLock?.();
  }

  if (!full && failure) throw new Error(failure);
  return full;
}

/** Extract the `error` field from a non-OK JSON response, defensively. */
async function readErrorMessage(response: Response): Promise<string> {
  try {
    const payload = (await response.json()) as { error?: unknown };
    if (typeof payload.error === "string" && payload.error.trim()) {
      return payload.error;
    }
  } catch {
    // Non-JSON body — fall through to a status-based message.
  }
  if (response.status === 401) return "Sign in to use AI Studio.";
  if (response.status === 503) {
    return "No AI key is configured for this assistant yet.";
  }
  return `AI service error (HTTP ${response.status}).`;
}

/**
 * Pull the JSON payload out of one SSE frame.
 *
 * A frame may contain comment/`event:` lines; only `data:` lines carry our
 * payload, and a multi-line `data:` block is joined with newlines per the SSE
 * spec.
 */
function parseFrame(frame: string): StreamEvent | null {
  const dataLines: string[] = [];
  for (const line of frame.split("\n")) {
    const trimmed = line.trimStart();
    if (!trimmed.startsWith("data:")) continue;
    dataLines.push(trimmed.slice(5).trimStart());
  }
  const payload = dataLines.join("\n").trim();
  if (!payload) return null;
  try {
    return JSON.parse(payload) as StreamEvent;
  } catch {
    return null;
  }
}

/**
 * Best-effort JSON extraction from a model reply.
 *
 * Models routinely wrap JSON in prose or a ```json fence, so the first balanced
 * object/array in the text is taken rather than trusting the whole string.
 */
export function extractJson<T>(text: string): T | null {
  if (!text) return null;
  const cleaned = text.replace(/```[a-zA-Z]*\n?/g, "").trim();

  const direct = tryParse<T>(cleaned);
  if (direct !== null) return direct;

  const start = cleaned.search(/[{[]/);
  if (start === -1) return null;

  const opener = cleaned[start];
  const closer = opener === "{" ? "}" : "]";
  let depth = 0;
  let inString = false;
  let escaped = false;

  for (let i = start; i < cleaned.length; i++) {
    const char = cleaned[i];
    if (inString) {
      if (escaped) escaped = false;
      else if (char === "\\") escaped = true;
      else if (char === '"') inString = false;
      continue;
    }
    if (char === '"') inString = true;
    else if (char === opener) depth++;
    else if (char === closer) {
      depth--;
      if (depth === 0) return tryParse<T>(cleaned.slice(start, i + 1));
    }
  }
  return null;
}

function tryParse<T>(value: string): T | null {
  try {
    return JSON.parse(value) as T;
  } catch {
    return null;
  }
}
