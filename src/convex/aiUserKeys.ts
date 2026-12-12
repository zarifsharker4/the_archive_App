import { getAuthUserId } from "@convex-dev/auth/server";
import { v } from "convex/values";
import { internalQuery, mutation, query } from "./_generated/server";
import {
  PROVIDERS,
  hasProviderKey,
  sanitizeKey,
  type Provider,
} from "./aiProviders";
import { providerById } from "../lib/ai-key-detect";
import { requireUser } from "./util";

/**
 * Per-user AI keys — the "bring your own key" replacement path.
 *
 * The three assistants run on the Dungeon Master's system-wide keys by default,
 * so a regular member never needs a credential of their own. A member who *does*
 * pay for an OpenRouter or Google key can paste it here; from that moment their
 * key replaces the system key **for their own requests only** (see
 * `keyCandidates`). Removing it drops them straight back onto the system key.
 *
 * Guarantees:
 *   - a caller can only ever read or write their own row (`getAuthUserId`);
 *   - the stored value never crosses the wire — `keyReport` returns a mode and
 *     a masked hint, never the key;
 *   - internal readers (`aiUserKeys.keysForUser`) are `internalQuery`s, so no
 *     client can call them at all;
 *   - the server sanitises on write *and* on read, so a pasted `Bearer ` prefix
 *     or newline can never produce an invalid header.
 */

export const PROVIDER_IDS = [
  "cerebro",
  "henderson",
  "archive",
  "gemini",
  "harrington",
] as const;

const providerValidator = v.union(
  v.literal("cerebro"),
  v.literal("henderson"),
  v.literal("archive"),
  v.literal("gemini"),
  v.literal("harrington"),
);

/**
 * A key shorter than this cannot be a real provider credential; rejecting it
 * here turns a silent 401 into an obvious form error.
 */
const MIN_KEY_LENGTH = 16;
const MAX_KEY_LENGTH = 400;

/** `sk-or-v1-abcd…wxyz` — enough to recognise the key, never enough to use it. */
export function maskKey(key: string): string {
  const value = key.trim();
  if (value.length <= 12) return "••••••";
  return `${value.slice(0, 6)}…${value.slice(-4)}`;
}

/** The caller's stored keys, sanitised, keyed by provider. Internal only. */
export const keysForUser = internalQuery({
  args: { subject: v.string() },
  handler: async (
    ctx,
    { subject },
  ): Promise<Partial<Record<Provider, string>>> => {
    // `subject` is the auth identity's user id. Normalising it (rather than
    // casting) means an identity minted by the federated freebuff provider —
    // which carries a foreign id — resolves to "no personal keys" instead of
    // throwing on a malformed document id.
    const userId = ctx.db.normalizeId("users", subject);
    if (!userId) return {};
    const user = await ctx.db.get(userId);
    const stored = user?.aiKeys;
    if (!stored) return {};
    const out: Partial<Record<Provider, string>> = {};
    for (const provider of PROVIDER_IDS) {
      const raw = stored[provider];
      if (typeof raw !== "string") continue;
      const clean = sanitizeKey(raw);
      if (clean) out[provider] = clean;
    }
    return out;
  },
});

/** Save (or replace) the caller's own key for one assistant. */
export const saveKey = mutation({
  args: { provider: providerValidator, key: v.string() },
  handler: async (ctx, { provider, key }) => {
    const { userId } = await requireUser(ctx);
    const clean = sanitizeKey(key);

    if (clean.length < MIN_KEY_LENGTH) {
      throw new Error(
        "That does not look like an API key — paste the full key from your provider dashboard.",
      );
    }
    if (clean.length > MAX_KEY_LENGTH) {
      throw new Error("That API key is too long to be valid.");
    }
    // Cheap sanity checks per provider so a pasted URL or the wrong provider's
    // key fails loudly here instead of as an opaque 401 later.
    if (
      (provider === "gemini" || provider === "harrington") &&
      clean.startsWith("sk-or-")
    ) {
      throw new Error(
        provider === "harrington"
          ? "That is an OpenRouter key. Harrington AI needs a Google AI Studio key (AQ.… or AIza…)."
          : "That is an OpenRouter key. Cerebro AI needs a Google AI Studio key.",
      );
    }
    if (
      (provider === "henderson" ||
        provider === "archive" ||
        provider === "cerebro") &&
      (clean.startsWith("AIza") || clean.startsWith("AQ."))
    ) {
      throw new Error(
        provider === "cerebro"
          ? "Cerebro Studio is OpenRouter-only now. Paste an OpenRouter key (sk-or-v1-…); Google AI Studio keys are no longer used."
          : "That is a Google key. Henderson AI and Archive AI need an OpenRouter key.",
      );
    }

    const user = await ctx.db.get(userId);
    if (!user) throw new Error("Sign in required");
    await ctx.db.patch(userId, {
      aiKeys: { ...(user.aiKeys ?? {}), [provider]: clean },
    });
    return { saved: true, provider, hint: maskKey(clean) };
  },
});

/** Remove the caller's own key for one assistant (back to the system key). */
export const removeKey = mutation({
  args: { provider: providerValidator },
  handler: async (ctx, { provider }) => {
    const { userId } = await requireUser(ctx);
    const user = await ctx.db.get(userId);
    if (!user?.aiKeys) return { removed: false };
    const next = { ...user.aiKeys };
    delete next[provider];
    await ctx.db.patch(userId, { aiKeys: next });
    return { removed: true };
  },
});

export interface ProviderKeyState {
  /**
   * `personal` — the caller's own key is billing this assistant;
   * `system`   — the deployment's dedicated key is in use;
   * `fallback` — the dedicated key is missing/refused and the provider
   *              fallback transport will serve the request;
   * `none`     — nothing can serve a request.
   */
  mode: "personal" | "system" | "fallback" | "none";
  /** Masked personal key, when one is saved. Never the key itself. */
  hint: string | null;
  /** Label of the transport actually used in `fallback` mode. */
  via: string | null;
}

/** What this caller's assistants will run on — modes only, never key values. */
export const keyReport = query({
  args: {},
  handler: async (ctx): Promise<Record<Provider, ProviderKeyState>> => {
    const userId = await getAuthUserId(ctx);
    const user = userId ? await ctx.db.get(userId) : null;
    const stored = user?.aiKeys ?? {};

    const stateFor = (provider: Provider): ProviderKeyState => {
      const raw = stored[provider];
      const personal = typeof raw === "string" ? sanitizeKey(raw) : "";
      if (personal) {
        return { mode: "personal", hint: maskKey(personal), via: null };
      }
      if (hasProviderKey(provider)) {
        return { mode: "system", hint: null, via: null };
      }
      const fallback = PROVIDERS[provider].fallback;
      if (fallback && hasProviderKey(fallback)) {
        return { mode: "fallback", hint: null, via: fallbackLabel(fallback) };
      }
      return { mode: "none", hint: null, via: null };
    };

    return {
      cerebro: stateFor("cerebro"),
      henderson: stateFor("henderson"),
      archive: stateFor("archive"),
      gemini: stateFor("gemini"),
      harrington: stateFor("harrington"),
    };
  },
});

/**
 * Assistants whose transport matches a detected provider.
 *
 * OpenRouter keys power the three OpenRouter assistants; Google keys power the
 * Gemini surface and Harrington AI. Every other provider is stored in the
 * vault and configured by base URL, but it is not silently fed into a transport
 * that cannot use it.
 */
const PROVIDER_MIRROR: Record<string, Provider[]> = {
  openrouter: ["henderson", "archive", "cerebro"],
  gemini: ["gemini", "harrington"],
};

/**
 * Save a key whose provider the server detected from the key itself.
 *
 * This is the replacement for the manual provider dropdown: the UI probes the
 * key, receives `provider`/`baseUrl`, and stores it here in one call. The
 * detected identity is kept alongside the key so the right client can be built
 * later, and OpenRouter/Google keys are mirrored onto the matching assistant
 * slots so the running assistants use them immediately.
 */
export const saveDetectedKey = mutation({
  args: {
    key: v.string(),
    provider: v.string(),
    label: v.string(),
    baseUrl: v.string(),
  },
  handler: async (ctx, { key, provider, label, baseUrl }) => {
    const { userId } = await requireUser(ctx);
    const info = providerById(provider);
    if (!info) throw new Error("That provider is not recognised.");
    const clean = sanitizeKey(key);
    if (clean.length < MIN_KEY_LENGTH) {
      throw new Error(
        "That does not look like an API key — paste the full key from your provider dashboard.",
      );
    }
    if (clean.length > MAX_KEY_LENGTH) {
      throw new Error("That API key is too long to be valid.");
    }

    const user = await ctx.db.get(userId);
    if (!user) throw new Error("Sign in required");

    const mirrored = PROVIDER_MIRROR[info.id] ?? [];
    const aiKeys = { ...(user.aiKeys ?? {}) };
    for (const slot of mirrored) aiKeys[slot] = clean;

    await ctx.db.patch(userId, {
      aiKeys: mirrored.length > 0 ? aiKeys : user.aiKeys,
      aiKeyVault: {
        provider: info.id,
        label: info.label,
        baseUrl: baseUrl || info.baseUrl,
        key: clean,
        verifiedAt: Date.now(),
      },
    });
    return { saved: true, provider: info.id, label: info.label, hint: maskKey(clean) };
  },
});

/** Remove the auto-detected key and the assistant slots it filled. */
export const removeDetectedKey = mutation({
  args: {},
  handler: async (ctx) => {
    const { userId } = await requireUser(ctx);
    const user = await ctx.db.get(userId);
    if (!user) return { removed: false };
    const vault = user.aiKeyVault;
    const aiKeys = { ...(user.aiKeys ?? {}) };
    if (vault) {
      for (const slot of PROVIDER_MIRROR[vault.provider] ?? []) {
        if (aiKeys[slot] === vault.key) delete aiKeys[slot];
      }
    }
    await ctx.db.patch(userId, {
      aiKeyVault: undefined,
      aiKeys,
    });
    return { removed: Boolean(vault) };
  },
});

/** The caller's auto-detected key — provider metadata and a masked hint only. */
export const detectedKey = query({
  args: {},
  handler: async (ctx) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) return null;
    const user = await ctx.db.get(userId);
    const vault = user?.aiKeyVault;
    if (!vault) return null;
    return {
      provider: vault.provider,
      label: vault.label,
      baseUrl: vault.baseUrl,
      hint: maskKey(vault.key),
      verifiedAt: vault.verifiedAt,
    };
  },
});

/** Human label for a fallback transport (never contains a key). */
export function fallbackLabel(provider: Provider): string {
  if (provider === "cerebro") return "Cerebro AI";
  if (provider === "gemini") return "Cerebro AI (legacy Gemini)";
  if (provider === "archive") return "Archive AI";
  if (provider === "harrington") return "Harrington AI";
  return "Henderson AI";
}
