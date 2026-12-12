import { v } from "convex/values";
import { action } from "./_generated/server";
import {
  detectCandidates,
  looksLikeApiKey,
  sanitizeApiKey,
  type AiProviderInfo,
} from "../lib/ai-key-detect";

/**
 * Universal API key detection.
 *
 * A member pastes any provider key and this action finds out who owns it: the
 * key prefix narrows the list, then each candidate answers a cheap `GET
 * /models` probe with that key. The winner's name and base URL are returned so
 * the UI can configure the right client without ever asking the user to pick a
 * provider first.
 *
 * Rules enforced here:
 *   - the key never leaves the server except as a masked value the caller
 *     already owns (the caller typed it, so echoing a mask is safe);
 *   - probes are short and bounded, so a wrong key cannot stall the panel;
 *   - a probe only counts as a match when the provider answers 2xx, so a key
 *     that belongs to another provider cannot be claimed by prefix alone.
 */

const PROBE_TIMEOUT_MS = 6000;
const TOTAL_BUDGET_MS = 20000;

export interface ProbeOutcome {
  id: string;
  label: string;
  status: number;
  ok: boolean;
}

async function probe(
  provider: AiProviderInfo,
  key: string,
): Promise<ProbeOutcome> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), PROBE_TIMEOUT_MS);
  try {
    const headers: Record<string, string> = {
      Accept: "application/json",
    };
    let url = provider.probeUrl;
    if (provider.auth === "bearer") {
      headers.Authorization = `Bearer ${key}`;
    } else if (provider.auth === "x-api-key") {
      headers["x-api-key"] = key;
      headers["anthropic-version"] = "2023-06-01";
    } else if (provider.auth === "query") {
      url = `${url}${url.includes("?") ? "&" : "?"}key=${encodeURIComponent(key)}`;
    }
    const response = await fetch(url, {
      method: "GET",
      headers,
      signal: controller.signal,
    });
    // Drain the body so the connection is released; nothing from it is used.
    await response.text().catch(() => "");
    return {
      id: provider.id,
      label: provider.label,
      status: response.status,
      ok: response.ok,
    };
  } catch {
    return { id: provider.id, label: provider.label, status: 0, ok: false };
  } finally {
    clearTimeout(timer);
  }
}

export const detect = action({
  args: { key: v.string() },
  handler: async (
    _ctx,
    { key },
  ): Promise<{
    verified: boolean;
    provider: string | null;
    label: string | null;
    baseUrl: string | null;
    tried: number;
    probes: ProbeOutcome[];
  }> => {
    const clean = sanitizeApiKey(key);
    if (!looksLikeApiKey(clean)) {
      return {
        verified: false,
        provider: null,
        label: null,
        baseUrl: null,
        tried: 0,
        probes: [],
      };
    }

    const probes: ProbeOutcome[] = [];
    const startedAt = Date.now();
    for (const provider of detectCandidates(clean)) {
      if (Date.now() - startedAt > TOTAL_BUDGET_MS) break;
      const outcome = await probe(provider, clean);
      probes.push(outcome);
      if (outcome.ok) {
        return {
          verified: true,
          provider: provider.id,
          label: provider.label,
          baseUrl: provider.baseUrl,
          tried: probes.length,
          probes,
        };
      }
    }

    return {
      verified: false,
      provider: null,
      label: null,
      baseUrl: null,
      tried: probes.length,
      probes,
    };
  },
});
