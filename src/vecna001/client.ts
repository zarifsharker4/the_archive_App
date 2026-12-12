/**
 * Vecna001 transport — one small, portable chat call.
 *
 * Uses the platform `fetch` only (browser, Android WebView, PC), so mobile and
 * browser builds are not blocked by a desktop-only SDK. A caller passes the
 * key it resolved from Master Controls; no key is read implicitly.
 *
 * This module is PARKED. It is not imported by the running app.
 */

import { VECNA001_CONFIG } from "./config";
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
