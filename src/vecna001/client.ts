/**
 * Vecna001 transport — one small, portable chat call.
 *
 * Uses the platform `fetch` only (browser, Android WebView, PC), so mobile and
 * browser builds are not blocked by a desktop-only SDK. A caller passes the
 * key it resolved from Master Controls; no key is read implicitly.
 *
 * This module is PARKED. It is not imported by the running app.
 */

import {
  VECNA001_CONFIG,
  VECNA001_TEST_TRANSPORT,
  type Vecna001ResolvedKey,
} from "./config";
import { VECNA001_SYSTEM } from "./persona";

export interface Vecna001Message {
  role: "system" | "user" | "assistant";
  content: string;
}

export interface Vecna001Reply {
  text: string;
  model: string;
  provider: string;
}

/**
 * Send one prompt to APInex (OpenAI-compatible).
 *
 * Returns `{ text, model, provider }`. A timeout aborts the request so a phone
 * never hangs. No streaming: the parked module needs one short answer only.
 */
export async function askVecna001(
  apiKey: string | null,
  input: string,
  options: {
    history?: Vecna001Message[];
    system?: string;
    model?: string;
    signal?: AbortSignal;
  } = {},
): Promise<Vecna001Reply> {
  const key = (apiKey ?? "").trim();
  if (!key) throw new Error("Vecna001 has no API key. Set one in Master Controls.");
  const prompt = input.trim();
  if (!prompt) throw new Error("Vecna001 needs a prompt.");

  const controller = new AbortController();
  const timer = setTimeout(
    () => controller.abort(),
    VECNA001_CONFIG.limits.requestTimeoutMs,
  );
  const onAbort = () => controller.abort();
  options.signal?.addEventListener("abort", onAbort);

  const messages: Vecna001Message[] = [
    {
      role: "system",
      content: options.system ?? VECNA001_SYSTEM,
    },
    ...(options.history ?? []).slice(-VECNA001_CONFIG.limits.maxTurns * 2),
    { role: "user", content: prompt },
  ];
  const model = options.model ?? VECNA001_CONFIG.provider.model;

  try {
    const response = await fetch(
      `${VECNA001_CONFIG.provider.baseUrl}/chat/completions`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${key}`,
        },
        body: JSON.stringify({
          model,
          messages,
          max_tokens: VECNA001_CONFIG.limits.maxOutputTokens,
          temperature: 0.4,
        }),
        signal: controller.signal,
      },
    );
    if (!response.ok) {
      const detail = await response.text().catch(() => "");
      throw new Error(
        `Vecna001 request failed (HTTP ${response.status}). ${detail.slice(0, 200)}`,
      );
    }
    const body = (await response.json()) as {
      choices?: { message?: { content?: string } }[];
      model?: string;
    };
    const text = body.choices?.[0]?.message?.content ?? "";
    return {
      text,
      model: body.model ?? model,
      provider: VECNA001_CONFIG.provider.label,
    };
  } finally {
    clearTimeout(timer);
    options.signal?.removeEventListener("abort", onAbort);
  }
}

/** One attempt against one pooled key. */
export interface Vecna001PoolAttempt {
  keyLabel: string;
  ok: boolean;
  detail: string;
}

/** The answer plus the attempt record the test bench prints. */
export interface Vecna001PoolReply {
  reply: Vecna001Reply;
  keyLabel: string;
  attempts: Vecna001PoolAttempt[];
}

/**
 * Ask the model through the shipped test key pool.
 *
 * Automatic fallback: keys are tried in order until one answers with 2xx. Every
 * attempt is recorded (label, ok, short detail) so Master Controls can show why
 * a key was skipped. No key is returned or logged; only its label leaves this
 * function. A 401/403 aborts the pool (the key is wrong for every model), while
 * 402/404/429/5xx move on to the next key.
 */
export async function askVecna001Pool(
  keys: readonly Vecna001ResolvedKey[],
  input: string,
  options: { model?: string } = {},
): Promise<Vecna001PoolReply> {
  const prompt = input.trim();
  if (!prompt) throw new Error("Vecna001 needs a prompt.");
  if (keys.length === 0) {
    throw new Error("No test key is enabled. Add or restore one in Master Controls.");
  }

  const attempts: Vecna001PoolAttempt[] = [];
  const model = options.model ?? VECNA001_TEST_TRANSPORT.model;

  for (const key of keys) {
    const controller = new AbortController();
    const timer = setTimeout(
      () => controller.abort(),
      VECNA001_TEST_TRANSPORT.requestTimeoutMs,
    );
    try {
      const response = await fetch(
        `${VECNA001_TEST_TRANSPORT.baseUrl}/chat/completions`,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${key.value}`,
            "X-Title": "The Archive · Vecna001 test bench",
          },
          body: JSON.stringify({
            model,
            messages: [
              { role: "system", content: VECNA001_SYSTEM },
              { role: "user", content: prompt },
            ],
            max_tokens: VECNA001_TEST_TRANSPORT.maxOutputTokens,
            temperature: 0.3,
          }),
          signal: controller.signal,
        },
      );
      if (!response.ok) {
        const detail = await response.text().catch(() => "");
        attempts.push({
          keyLabel: key.label,
          ok: false,
          detail: `HTTP ${response.status} ${detail.slice(0, 140)}`.trim(),
        });
        if (response.status === 401 || response.status === 403) break;
        continue;
      }
      const body = (await response.json()) as {
        choices?: { message?: { content?: string } }[];
        model?: string;
        error?: { message?: string };
      };
      const text = body.choices?.[0]?.message?.content ?? "";
      if (!text) {
        attempts.push({
          keyLabel: key.label,
          ok: false,
          detail: body.error?.message ?? "Empty completion.",
        });
        continue;
      }
      attempts.push({ keyLabel: key.label, ok: true, detail: "HTTP 200" });
      return {
        reply: {
          text,
          model: body.model ?? model,
          provider: VECNA001_TEST_TRANSPORT.label,
        },
        keyLabel: key.label,
        attempts,
      };
    } catch (error) {
      attempts.push({
        keyLabel: key.label,
        ok: false,
        detail: error instanceof Error ? error.message : "Network error.",
      });
    } finally {
      clearTimeout(timer);
    }
  }

  throw new Error(
    `Every test key failed. ${attempts
      .map((attempt) => `${attempt.keyLabel}: ${attempt.detail}`)
      .join(" · ")}`,
  );
}
