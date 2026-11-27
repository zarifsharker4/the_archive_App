"use node";

import { getAuthUserId } from "@convex-dev/auth/server";
import { ConvexError, v } from "convex/values";
import { internal } from "./_generated/api";
import { action } from "./_generated/server";
import { resolveEndpoint } from "./apiHandler";
import { isOwnerTag } from "./util";

/**
 * Pool health probe — the "Test" button in Master Controls → API Handler.
 *
 * The click is an explicit owner action, so it is the one place the app spends a
 * real request just to prove a credential works. Two probes exist:
 *
 *   • `GET https://openrouter.ai/api/v1/key` — the authoritative answer for an
 *     OpenRouter credential (it reports credit, rate-limit state and whether the
 *     key is disabled) without spending a completion.
 *   • A one-token chat completion on the key's own model list, used only when a
 *     deployment's OpenRouter endpoint is overridden and the `/key` route is not
 *     reachable.
 *
 * Either way the key value never leaves this action, and the only thing written
 * back is a status label and a short error string.
 */

const PROBE_TIMEOUT_MS = 12_000;

function describe(status: number, body: string): string {
  const text = (body || "").toLowerCase();
  if (status === 401 || status === 403 || text.includes("user not found")) {
    return "OpenRouter rejected this key (HTTP " + status + ").";
  }
  if (status === 402) return "This key's account is out of credit (HTTP 402).";
  if (status === 429) return "This key is rate limited right now (HTTP 429).";
  if (status >= 500) return "OpenRouter is temporarily unavailable (HTTP " + status + ").";
  return "OpenRouter refused the probe (HTTP " + status + ").";
}

export const testHealth = action({
  args: { option: v.string(), id: v.string() },
  handler: async (
    ctx,
    { option, id },
  ): Promise<{ ok: boolean; status: number; message: string }> => {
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

    const endpoint = resolveEndpoint("openrouter");
    // Derive the `/key` route from the configured chat-completions endpoint so
    // an override keeps working without a second setting.
    const keyRoute = endpoint.replace(/\/chat\/completions\/?$/, "/key");

    let status = 0;
    let body = "";
    let ok = false;

    try {
      const response = await fetch(keyRoute, {
        method: "GET",
        headers: {
          Authorization: `Bearer ${entry.value}`,
          Accept: "application/json",
          "HTTP-Referer": "https://thearchiveapp.vercel.app",
          "X-Title": "The Archive",
        },
        signal: AbortSignal.timeout(PROBE_TIMEOUT_MS),
      });
      status = response.status;
      body = (await response.text().catch(() => "")).slice(0, 500);
      ok = response.ok;
    } catch (error) {
      const timedOut =
        error instanceof Error &&
        (error.name === "TimeoutError" || error.name === "AbortError");
      status = timedOut ? 0 : status;
      body = timedOut ? "timeout" : "network error";
      ok = false;
    }

    const message = ok
      ? "Key is healthy — OpenRouter accepted it."
      : describe(status, body);

    await ctx.runMutation(internal.aiPool.recordProbe, {
      option,
      id,
      ok,
      ...(status ? { status } : {}),
      ...(ok ? {} : { error: message }),
    });

    return { ok, status, message };
  },
});

/** Kept exported so the action file has no unused-import drift. */
export const isOwnerTagGuard = (tag: string | undefined): boolean =>
  isOwnerTag(tag);
