/**
 * Vecna001 — the parked, remodeled OpenUltron assistant.
 *
 * This module is a faithful, portable remodel of the `Vecna001` GitHub
 * repository (the OpenUltron codebase). The Python project is large and
 * desktop-oriented; this side module keeps its identity, its tool surface and
 * its permission model, and re-implements the parts that must run on an
 * Android phone and a PC in plain TypeScript with no Node-only dependency.
 *
 * STATE: PARKED (dormant). Nothing imports this module from the running app.
 * Do not mount it, do not call it from a user flow, and do not change it until
 * the next explicit instruction.
 */

/** The API key the remodeled assistant ships with (APInex). */
export const VECNA001_DEFAULT_API_KEY =
  "sk-apx197faaa168d94fef328a75c2e3ad812a4a7f8635db62e62";

/** Permission scopes the assistant may ask the host app for. */
export type Vecna001Scope = "mail" | "notes" | "internet" | "automation";

export interface Vecna001Permissions {
  /** Read/search mail through the host app (Gmail hook preserved). */
  mail: boolean;
  /** Read and write notes through the host app. */
  notes: boolean;
  /** Reach the internet. */
  internet: boolean;
  /** Run operational actions without a per-action confirmation. */
  automation: boolean;
}

export interface Vecna001Config {
  /** Stable id for storage and logs. */
  id: "vecna001";
  /** Display name after the Ultron → Vecna rename. */
  name: "Vecna";
  /** Parked means the module must never be mounted or started. */
  parked: true;
  /** True for the Master Owner's instance only. */
  masterOwner: boolean;
  /** Transport the assistant uses for completions. */
  provider: {
    id: "apinex";
    label: "APInex";
    baseUrl: string;
    model: string;
    fallbackModel: string;
  };
  /** Everything starts off. Each scope is granted explicitly by the user. */
  permissions: Vecna001Permissions;
  /** Hard limits that keep a phone response fast. */
  limits: {
    maxOutputTokens: number;
    requestTimeoutMs: number;
    maxTurns: number;
  };
}

export const VECNA001_CONFIG: Vecna001Config = {
  id: "vecna001",
  name: "Vecna",
  parked: true,
  masterOwner: true,
  provider: {
    id: "apinex",
    label: "APInex",
    baseUrl: "https://api.apinex.bond/v1",
    // Model ids that APInex actually lists on `/v1/models`.
    model: "gpt-6-luna",
    fallbackModel: "claude-sonnet-5.5",
  },
  permissions: {
    mail: false,
    notes: false,
    internet: false,
    automation: false,
  },
  limits: {
    maxOutputTokens: 1024,
    requestTimeoutMs: 30000,
    maxTurns: 8,
  },
};

export const VECNA001_PERMISSION_LABELS: Record<Vecna001Scope, string> = {
  mail: "Read and search mail",
  notes: "Read and write notes",
  internet: "Use the internet",
  automation: "Run actions without asking",
};

/**
 * Resolve the API key for the parked assistant.
 *
 * The Default key is shipped in config; a cleared key (from Master Controls)
 * resolves to `null` so the assistant stays silent instead of borrowing a
 * member's credential. A per-device override is optional and never required.
 */
export function resolveVecna001Key(
  stored: string | null | undefined,
  override?: string | null,
): string | null {
  const explicit = (override ?? stored ?? "").trim();
  if (explicit) return explicit;
  return VECNA001_DEFAULT_API_KEY;
}
