import { v } from "convex/values";
import { action } from "./_generated/server";
import { providerCandidates, type DetectedProvider } from "../lib/api-handler-meta";

/**
 * Automatic API-key provider detection + fallback probing.
 *
 * The owner never chooses a provider from a dropdown. A pasted credential is
 * classified from its own format first (`AIza…`/`AQ.…` → Google Gemini,
 * `sk-or-…` → OpenRouter, `sk-ant-…` → Anthropic, other `sk-…` → OpenAI) and
 * then actually tested, primary transport first. A failed candidate (401,
 * quota, model error) falls through to the next plausible transport, so the
 * response always names the provider that really answered — a Google key is
 * never reported as OpenRouter.
 *
 * Keys are only used for the probe request itself: nothing is stored here.
 */

interface ProbeResult {
  provider: DetectedProvider;
  label: string;
  ok: boolean;
  status: number;
  note: string;
}

const TIMEOUT_MS = 9_000;

async function fetchWithTimeout(url: string, init: RequestInit): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

async function testProvider(
  provider: DetectedProvider,
  key: string,
): Promise<Omit<ProbeResult, "label">> {
  try {
    if (provider === "google") {
      // Generative Language API: the key is a query parameter, not a header.
      const res = await fetchWithTimeout(
        `https://generativelanguage.googleapis.com/v1beta/models?key=${encodeURIComponent(key)}`,
        { method: "GET" },
      );
      return {
        provider,
        ok: res.ok,
        status: res.status,
        note: res.ok
          ? "Google Gemini accepted the key."
          : `Google rejected the key (HTTP ${res.status}).`,
      };
    }
    if (provider === "openrouter") {
      // `/key` is authenticated — unlike `/models`, which answers 200 to
      // anyone, so it can actually distinguish a real OpenRouter key.
      const res = await fetchWithTimeout("https://openrouter.ai/api/v1/key", {
        method: "GET",
        headers: { Authorization: `Bearer ${key}` },
      });
      return {
        provider,
        ok: res.ok,
        status: res.status,
        note: res.ok
          ? "OpenRouter accepted the key."
          : `OpenRouter rejected the key (HTTP ${res.status}).`,
      };
    }
    if (provider === "anthropic") {
      const res = await fetchWithTimeout("https://api.anthropic.com/v1/models", {
        method: "GET",
        headers: {
          "x-api-key": key,
          "anthropic-version": "2023-06-01",
        },
      });
      return {
        provider,
        ok: res.ok,
        status: res.status,
        note: res.ok
          ? "Anthropic accepted the key."
          : `Anthropic rejected the key (HTTP ${res.status}).`,
      };
    }
    if (provider === "deepseek") {
      // DeepSeek's balance endpoint is authenticated, so it distinguishes a
      // real DeepSeek credential from an OpenAI one.
      const res = await fetchWithTimeout("https://api.deepseek.com/user/balance", {
        method: "GET",
        headers: { Authorization: `Bearer ${key}` },
      });
      return {
        provider,
        ok: res.ok,
        status: res.status,
        note: res.ok
          ? "DeepSeek accepted the key."
          : `DeepSeek rejected the key (HTTP ${res.status}).`,
      };
    }
    // OpenAI and OpenAI-compatible endpoints.
    const res = await fetchWithTimeout("https://api.openai.com/v1/models", {
      method: "GET",
      headers: { Authorization: `Bearer ${key}` },
    });
    return {
      provider,
      ok: res.ok,
      status: res.status,
      note: res.ok
        ? "OpenAI accepted the key."
        : `OpenAI rejected the key (HTTP ${res.status}).`,
    };
  } catch (error) {
    return {
      provider,
      ok: false,
      status: 0,
      note:
        error instanceof Error && error.name === "AbortError"
          ? "The provider did not answer in time."
          : "Could not reach that provider.",
    };
  }
}

export const probeProviders = action({
  args: { key: v.string() },
  handler: async (_ctx, { key }) => {
    const clean = key.trim();
    if (clean.length < 8) throw new Error("Paste a complete API key first.");

    // Primary first, then the fallback chain. Stop as soon as one answers so
    // the owner sees the true provider instead of a guess.
    const candidates = providerCandidates(clean).slice(0, 5);
    const results: ProbeResult[] = [];
    let detected: DetectedProvider | null = null;
    let detectedLabel = "Unverified";
    let detectedIndex = 0;

    for (let index = 0; index < candidates.length; index++) {
      const candidate = candidates[index];
      const result = await testProvider(candidate.id, clean);
      results.push({ ...result, label: candidate.label });
      if (result.ok) {
        detected = candidate.id;
        detectedLabel = candidate.label;
        detectedIndex = index;
        break;
      }
    }

    return {
      detected,
      label: detectedLabel,
      detectedIndex,
      results,
      formatGuess: candidates[0]?.label ?? "Unknown",
    };
  },
});
