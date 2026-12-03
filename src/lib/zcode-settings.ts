import { KEY_PROVIDER_OPTIONS, type HandlerKeyProvider } from "@/lib/api-handler-meta";

/**
 * Z Code settings — the config code and provider credentials that belong to the
 * terminal surface itself.
 *
 * Everything lives in this device's localStorage, exactly like the other
 * Archive secrets (`src/lib/harrington-secrets.ts`): the values never leave the
 * browser, and the API keys are never sent to Convex. A saved config code is
 * what attaches Harrington to the terminal for a non-Pro session; a saved
 * provider key is what lets the owner route their own requests instead of the
 * shared key.
 */

export type ZcodeProvider = Exclude<HandlerKeyProvider, "auto">;

export interface ZcodeSettings {
  /** The descriptor pasted from AI Hub → Harrington → "Get config code". */
  configCode: string;
  /** Which provider the saved key belongs to. */
  provider: ZcodeProvider;
  /** Provider id → key. Stored masked in the UI, kept per provider. */
  apiKeys: Partial<Record<ZcodeProvider, string>>;
}

export const ZCODE_PROVIDERS = KEY_PROVIDER_OPTIONS.filter(
  (option): option is { id: ZcodeProvider; label: string; hint: string } =>
    option.id !== "auto",
);

const STORAGE_KEY = "archive.zcode.settings.v1";

const EMPTY: ZcodeSettings = { configCode: "", provider: "openai", apiKeys: {} };

export function readZcodeSettings(): ZcodeSettings {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return { ...EMPTY, apiKeys: {} };
    const parsed = JSON.parse(raw) as Partial<ZcodeSettings>;
    const apiKeys: ZcodeSettings["apiKeys"] = {};
    if (parsed.apiKeys && typeof parsed.apiKeys === "object") {
      for (const [provider, value] of Object.entries(parsed.apiKeys)) {
        if (typeof value === "string" && value.trim()) {
          apiKeys[provider as ZcodeProvider] = value.trim();
        }
      }
    }
    const provider = ZCODE_PROVIDERS.some((p) => p.id === parsed.provider)
      ? (parsed.provider as ZcodeProvider)
      : "openai";
    return {
      configCode: typeof parsed.configCode === "string" ? parsed.configCode : "",
      provider,
      apiKeys,
    };
  } catch {
    return { ...EMPTY, apiKeys: {} };
  }
}

function write(next: ZcodeSettings): ZcodeSettings {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
  } catch {
    /* private mode / quota — the settings stay in memory for this session */
  }
  return next;
}

export function saveZcodeConfigCode(code: string): ZcodeSettings {
  return write({ ...readZcodeSettings(), configCode: code.trim() });
}

export function saveZcodeProvider(provider: ZcodeProvider): ZcodeSettings {
  return write({ ...readZcodeSettings(), provider });
}

export function saveZcodeApiKey(
  provider: ZcodeProvider,
  key: string,
): ZcodeSettings {
  const current = readZcodeSettings();
  return write({
    ...current,
    provider,
    apiKeys: { ...current.apiKeys, [provider]: key.trim() },
  });
}

export function clearZcodeApiKey(provider: ZcodeProvider): ZcodeSettings {
  const current = readZcodeSettings();
  const apiKeys = { ...current.apiKeys };
  delete apiKeys[provider];
  return write({ ...current, apiKeys });
}

/** `sk-abc…1234` — enough to recognise a key without revealing it. */
export function maskKey(key: string): string {
  const clean = key.trim();
  if (!clean) return "";
  if (clean.length <= 8) return `${clean.slice(0, 2)}…${clean.slice(-2)}`;
  return `${clean.slice(0, 4)}…${clean.slice(-4)}`;
}

/** A saved config code attaches Harrington even without a Pro entitlement. */
export function hasHarringtonConfig(settings: ZcodeSettings): boolean {
  return settings.configCode.trim().length >= 8;
}
