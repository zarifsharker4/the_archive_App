"use node";

import { getAuthUserId } from "@convex-dev/auth/server";
import { ConvexError, v } from "convex/values";
import { internal } from "./_generated/api";
import { action } from "./_generated/server";
import { resolveEndpoint } from "./apiHandler";
import { resolveWireProvider, type WireProvider } from "./aiTransport";
import { isOwnerTag } from "./util";

/**
 * Pool health probe — the "Test" button in Master Controls → API Handler.
 *
 * The click is an explicit owner action, so it is the one place the app spends a
 * real request just to prove a credential works.
 *
 * **The probe follows the key, not the app.** It used to test every key against
 * OpenRouter's `/key` route, which meant a perfectly valid Google AI Studio
 * (`AIza…`) credential was answered with OpenRouter's 401/402 and then written
 * back as `invalid`/`exhausted` — the reported "valid Gemini key shows an
 * invalid key or an OpenRouter 402" bug. Each key is now classified by its
 * owner-assigned provider (falling back to its own prefix) and probed on that
 * provider's authenticated route:
 *
 *   • Google Gemini — `GET /v1beta/models?key=…`
 *   • OpenRouter    — `GET /api/v1/key` (reports credit and disabled state)
 *   • Anthropic     — `GET /v1/models`
 *   • OpenAI        — `GET /v1/models`
 *   • DeepSeek      — `GET /user/balance`
 *
 * The key value never leaves this action, and the only thing written back is a
 * status label and a short error string.
 */

const PROBE_TIMEOUT_MS = 12_000;

const PROVIDER_LABEL: Record<WireProvider, string> = {
  google: "Google Gemini",
  openrouter: "OpenRouter",
  anthropic: "Anthropic",
  openai: "OpenAI",
  deepseek: "DeepSeek",
};

/** The authenticated, credit-aware route for one provider. */
function probeRequest(
  provider: WireProvider,
  key: string,
): { url: string; headers: Record<string, string> } {
  if (provider === "google") {
    return {
      url: `https://generativelanguage.googleapis.com/v1beta/models?key=${encodeURIComponent(
        key,
      )}`,
      headers: { Accept: "application/json" },
    };
  }
  if (provider === "anthropic") {
    return {
      url: "https://api.anthropic.com/v1/models",
      headers: {
        "x-api-key": key,
        "anthropic-version": "2023-06-01",
        Accept: "application/json",
      },
    };
  }
  if (provider === "deepseek") {
    return {
      url: "https://api.deepseek.com/user/balance",
      headers: { Authorization: `Bearer ${key}`, Accept: "application/json" },
    };
  }
  if (provider === "openai") {
    return {
      url: "https://api.openai.com/v1/models",
      headers: { Authorization: `Bearer ${key}`, Accept: "application/json" },
    };
  }
  // OpenRouter: derive the `/key` route from the configured endpoint, so an
  // endpoint override keeps working without a second setting.
  const endpoint = resolveEndpoint("openrouter");
  return {
    url: endpoint.replace(/\/chat\/completions\/?$/, "/key"),
    headers: {
      Authorization: `Bearer ${key}`,
      Accept: "application/json",
      "HTTP-Referer": "https://thearchiveapp.vercel.app",
      "X-Title": "The Archive",
    },
  };
}

function describe(provider: WireProvider, status: number): string {
  const label = PROVIDER_LABEL[provider];
  if (status === 401 || status === 403) return `${label} rejected this key (HTTP ${status}).`;
  if (status === 402) return `${label} reports this key's account is out of credit (HTTP 402).`;
  if (status === 429) return `${label} is rate limiting this key right now (HTTP 429).`;
  if (status === 404) return `${label} did not expose its probe route (HTTP 404) — the key was not judged.`;
  if (status >= 500) return `${label} is temporarily unavailable (HTTP ${status}).`;
  return `${label} refused the probe (HTTP ${status}).`;
}

export const testHealth = action({
  args: { option: v.string(), id: v.string() },
  handler: async (
    ctx,
    { option, id },
  ): Promise<{ ok: boolean; status: number; message: string; provider: string }> => {
    const userId = await getAuthUserId(ctx);
    if (!userId) throw new ConvexError("Sign in to test an API key.");
    const me = await ctx.runQuery(internal.vecna.ownerCheckInternal, {});
    if (!me.isOwner) {
      throw new ConvexError("Only the Dungeon Master can test API keys.");
    }

    const entry = await ctx.runQuery(internal.aiPool.readKeyForProbeInternal, {
      option,
      id,
    });
    if (!entry) throw new ConvexError("That key is no longer in the pool.");

    // The owner's provider choice decides; otherwise the key's own format does.
    // An unrecognised credential keeps the historical OpenRouter probe.
    const provider: WireProvider =
      resolveWireProvider(entry.provider, entry.value) ?? "openrouter";
    const request = probeRequest(provider, entry.value);

    let status = 0;
    let body = "";
    let ok = false;

    try {
      const response = await fetch(request.url, {
        method: "GET",
        headers: request.headers,
        signal: AbortSignal.timeout(PROBE_TIMEOUT_MS),
      });
      status = response.status;
      body = (await response.text().catch(() => "")).slice(0, 500);
      ok = response.ok;
    } catch (error) {
      const timedOut =
        error instanceof Error &&
        (error.name === "TimeoutError" || error.name === "AbortError");
      status = 0;
      body = timedOut ? "timeout" : "network error";
      ok = false;
    }
    void body;

    const message = ok
      ? `Key is healthy — ${PROVIDER_LABEL[provider]} accepted it.`
      : describe(provider, status);

    await ctx.runMutation(internal.aiPool.recordProbe, {
      option,
      id,
      ok,
      ...(status ? { status } : {}),
      ...(ok ? {} : { error: message }),
    });

    return { ok, status, message, provider: PROVIDER_LABEL[provider] };
  },
});

/** Kept exported so the action file has no unused-import drift. */
export const isOwnerTagGuard = (tag: string | undefined): boolean =>
  isOwnerTag(tag);
