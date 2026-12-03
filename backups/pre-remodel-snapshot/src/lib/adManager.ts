/**
 * Ad Studio — the single definition of what an ad placement is, what modes a
 * placement can run in, and how the saved Master Controls row resolves into
 * something a component can render.
 *
 * This module is imported by BOTH the browser and the Convex backend, so it
 * must stay free of `import.meta.env` and DOM access. Environment fallbacks
 * live in `src/lib/platform.ts` (`readAdEnv`) and are merged in with
 * `mergeAdEnv` — configuration saved from Master Controls always wins, the
 * build-time `VITE_*` values only fill fields the owner left empty.
 *
 * Nothing in here ever invents a live ad network call: a placement renders
 * exactly what the owner saved (or what the build environment supplied), and a
 * `disabled` placement renders nothing at all.
 */

/** How a single placement is served. */
export type AdMode =
  | "disabled"
  | "house-safe"
  | "adsense-code"
  | "admob-config"
  | "custom-snippet";

export const AD_MODES: { id: AdMode; label: string; hint: string }[] = [
  {
    id: "disabled",
    label: "Disabled",
    hint: "Nothing renders in this slot. No impression is counted.",
  },
  {
    id: "house-safe",
    label: "House-safe card",
    hint: "Clean Studio-certified house card — no network call, family friendly.",
  },
  {
    id: "adsense-code",
    label: "AdSense code",
    hint: "Uses the saved AdSense client/slot IDs (or the VITE_ADSENSE_* fallbacks).",
  },
  {
    id: "admob-config",
    label: "AdMob config",
    hint: "Uses the saved AdMob unit IDs; renders a native-config placeholder on the web.",
  },
  {
    id: "custom-snippet",
    label: "Custom snippet",
    hint: "Runs the raw approved HTML/JS pasted below, exactly as saved.",
  },
];

/** The four placements this app ships. */
export type AdSlotId =
  | "studio_export"
  | "floating_banner"
  | "vault_gate"
  | "manifesto_inline";

export interface AdSlotMeta {
  id: AdSlotId;
  label: string;
  /** Where it appears, in plain language. */
  where: string;
  /** Timed gates count down; inline slots are static. */
  timed: boolean;
}

export const AD_SLOTS: AdSlotMeta[] = [
  {
    id: "studio_export",
    label: "Cerebro Studio · Video Export",
    where: "5-second window before a rendered export unlocks its download.",
    timed: true,
  },
  {
    id: "floating_banner",
    label: "Floating / Overlay Banner",
    where:
      "Non-blocking banner over active views, zero permanent layout space, 5-second countdown then ✕.",
    timed: true,
  },
  {
    id: "vault_gate",
    label: "File Vault · Open / Download",
    where: "5-second window when any eligible account opens or downloads a vault file.",
    timed: true,
  },
  {
    id: "manifesto_inline",
    label: "Inline slot under the Brand Manifesto",
    where: "Static block directly below the manifesto and its action buttons.",
    timed: false,
  },
];

export interface AdPlacementConfig {
  slot: AdSlotId;
  enabled: boolean;
  mode: AdMode;
  /** Raw AdSense/AdMob/custom snippet or JSON pasted by the owner. */
  code: string;
  /** House-card / fallback copy. */
  headline: string;
  body: string;
  ctaLabel: string;
  ctaHref: string;
}

export interface AdConfig {
  /**
   * Master Ad Mode switch. Ads only render when this is ON; turning it off
   * leaves every structural slot in place but shows nothing and counts no
   * impression. Exempt accounts are unaffected either way.
   */
  enabled: boolean;
  globalMode: AdMode;
  adsenseClient: string;
  adsenseSlotBanner: string;
  adsenseSlotManifesto: string;
  adsenseSlotVideoExport: string;
  adsenseSlotFileVault: string;
  admobAppId: string;
  admobBannerId: string;
  admobInterstitialId: string;
  customScriptUrl: string;
  /** Free tier daily ad cap — always inside 25..40. */
  freeDailyCap: number;
  proDailyCap: number;
  ultraDailyCap: number;
  proDailySkips: number;
  ultraDailySkips: number;
  placements: AdPlacementConfig[];
}

export interface AdConfigRecord extends AdConfig {
  isCustom: boolean;
  updatedAt: number | null;
  updatedBy: string | null;
}

/** Hard limits the Master Controls form and the backend both enforce. */
export const FREE_CAP_MIN = 25;
export const FREE_CAP_MAX = 40;
export const FREE_CAP_DEFAULT = 35;
export const PRO_DAILY_CAP = 25;
export const ULTRA_DAILY_CAP = 25;
export const PRO_DAILY_SKIPS = 20;
export const ULTRA_DAILY_SKIPS = 35;

/** Every timed gate counts down exactly five seconds. */
export const AD_TIMER_SECONDS = 5;

/**
 * The Free tier's Cerebro Studio entry gate.
 *
 * A member picks how the minute is paid: one continuous 60-second House-Safe
 * card, or three 20-second cards they can spread across the session. Both add
 * up to the same minute and both count one impression per card, so the daily
 * cap (25–40 on Free) still governs them exactly as before.
 */
export const CEREBRO_GATE_SECONDS = 60;
export const CEREBRO_GATE_SEGMENT_SECONDS = 20;
export const CEREBRO_GATE_SEGMENTS = 3;

/** Earned bypass credits a Free account can hold at once. */
export const MAX_BYPASS_CREDITS = 5;

/** House cards shown when no network ad is configured. */
export const HOUSE_ADS: { headline: string; body: string; ctaLabel: string; ctaHref: string }[] =
  [
    {
      headline: "The Archive · Studio",
      body: "Offline-first creative tools — drops, notes, audio and Cerebro, all on pure OLED black.",
      ctaLabel: "Open the Grid",
      ctaHref: "/dashboard",
    },
    {
      headline: "Cerebro Studio",
      body: "Cut, grade and render your own films locally. 480p to 4K, no upload, no watermark.",
      ctaLabel: "Try Cerebro",
      ctaHref: "/dashboard/tools/cerebro",
    },
    {
      headline: "The Vault",
      body: "PIN-locked, device-local storage for anything. Your files never leave the machine.",
      ctaLabel: "Open Settings",
      ctaHref: "/dashboard/settings",
    },
  ];

function defaultPlacement(slot: AdSlotId): AdPlacementConfig {
  const house = HOUSE_ADS[AD_SLOTS.findIndex((s) => s.id === slot) % HOUSE_ADS.length];
  return {
    slot,
    enabled: true,
    mode: "house-safe",
    code: "",
    headline: house.headline,
    body: house.body,
    ctaLabel: house.ctaLabel,
    ctaHref: house.ctaHref,
  };
}

export const DEFAULT_AD_CONFIG: AdConfig = {
  // House-Safe is the shipped default: Ad Mode is ON and every placement
  // promotes The Archive itself. Switching to Ad Provider Mode in Master
  // Controls starts serving the configured AdSense/AdMob/snippet units.
  enabled: true,
  globalMode: "house-safe",
  adsenseClient: "",
  adsenseSlotBanner: "",
  adsenseSlotManifesto: "",
  adsenseSlotVideoExport: "",
  adsenseSlotFileVault: "",
  admobAppId: "",
  admobBannerId: "",
  admobInterstitialId: "",
  customScriptUrl: "",
  freeDailyCap: FREE_CAP_DEFAULT,
  proDailyCap: PRO_DAILY_CAP,
  ultraDailyCap: ULTRA_DAILY_CAP,
  proDailySkips: PRO_DAILY_SKIPS,
  ultraDailySkips: ULTRA_DAILY_SKIPS,
  placements: AD_SLOTS.map((slot) => defaultPlacement(slot.id)),
};

/**
 * Brand safety — no gambling/betting, no adult/NSFW, no deceptive/scareware
 * copy in any slot, preset, house card or pasted snippet.
 */
const BRAND_SAFE_RULES: { pattern: RegExp; reason: string }[] = [
  {
    pattern:
      /\b(casino|gambl\w*|sportsbook|betting|bet365|poker|slot machine|roulette|lottery|jackpot|bookmaker)\b/i,
    reason: "gambling or betting content",
  },
  {
    pattern:
      /\b(adult|nsfw|porn\w*|xxx|escort\w*|onlyfans|camgirl|hentai|erotic)\b/i,
    reason: "adult or NSFW content",
  },
  {
    pattern:
      /\b(virus detected|your (pc|device|computer) is infected|malware|spyware|ransomware|scareware|clickbait prize|you (have )?won|claim your prize|act now or lose|hacked)\b/i,
    reason: "deceptive or scareware content",
  },
];

export interface BrandSafetyResult {
  safe: boolean;
  reason: string | null;
}

/** Check arbitrary ad copy or a pasted snippet before it is saved. */
export function checkBrandSafe(...parts: (string | null | undefined)[]): BrandSafetyResult {
  const text = parts.filter(Boolean).join("\n");
  if (!text.trim()) return { safe: true, reason: null };
  for (const rule of BRAND_SAFE_RULES) {
    if (rule.pattern.test(text)) {
      return { safe: false, reason: rule.reason };
    }
  }
  return { safe: true, reason: null };
}

/** The saved placement for a slot, falling back to its shipped default. */
export function placementOf(config: AdConfig, slot: AdSlotId): AdPlacementConfig {
  return (
    config.placements.find((placement) => placement.slot === slot) ??
    DEFAULT_AD_CONFIG.placements.find((placement) => placement.slot === slot) ??
    defaultPlacement(slot)
  );
}

/** AdSense slot id saved for a placement (falls back to the generic slot). */
export function adsenseSlotFor(config: AdConfig, slot: AdSlotId): string {
  switch (slot) {
    case "manifesto_inline":
      return config.adsenseSlotManifesto;
    case "studio_export":
      return config.adsenseSlotVideoExport;
    case "vault_gate":
      return config.adsenseSlotFileVault;
    default:
      return config.adsenseSlotBanner;
  }
}

/** Per-tier daily ad cap, resolved from the saved configuration. */
export function dailyCapFor(config: AdConfig, plan: "free" | "pro" | "ultra"): number {
  if (plan === "pro") return config.proDailyCap || PRO_DAILY_CAP;
  if (plan === "ultra") return config.ultraDailyCap || ULTRA_DAILY_CAP;
  const cap = config.freeDailyCap || FREE_CAP_DEFAULT;
  return Math.min(FREE_CAP_MAX, Math.max(FREE_CAP_MIN, cap));
}

/** Per-tier instant ad-skip allowance. */
export function dailySkipsFor(config: AdConfig, plan: "free" | "pro" | "ultra"): number {
  if (plan === "pro") return config.proDailySkips ?? PRO_DAILY_SKIPS;
  if (plan === "ultra") return config.ultraDailySkips ?? ULTRA_DAILY_SKIPS;
  return 0;
}

/** Environment fallbacks supplied by `readAdEnv()` in `platform.ts`. */
export interface AdEnv {
  adsenseClient?: string;
  adsenseSlotBanner?: string;
  adsenseSlotManifesto?: string;
  adsenseSlotVideoExport?: string;
  adsenseSlotFileVault?: string;
  admobBannerId?: string;
  admobInterstitialId?: string;
  adsenseSlot?: string;
  customScriptUrl?: string;
}

/**
 * Merge build-time `VITE_*` ad values into the saved configuration.
 *
 * Saved Master Controls values always win: an env value only fills a field the
 * owner left empty, so pasting a client ID in Master Controls immediately
 * overrides whatever was baked into the bundle.
 */
export function mergeAdEnv(config: AdConfig, env: AdEnv): AdConfig {
  const pick = (saved: string, fallback?: string) =>
    saved.trim() ? saved : (fallback ?? "").trim();
  return {
    ...config,
    adsenseClient: pick(config.adsenseClient, env.adsenseClient),
    adsenseSlotBanner: pick(config.adsenseSlotBanner, env.adsenseSlotBanner ?? env.adsenseSlot),
    adsenseSlotManifesto: pick(config.adsenseSlotManifesto, env.adsenseSlotManifesto),
    adsenseSlotVideoExport: pick(config.adsenseSlotVideoExport, env.adsenseSlotVideoExport),
    adsenseSlotFileVault: pick(config.adsenseSlotFileVault, env.adsenseSlotFileVault),
    admobBannerId: pick(config.admobBannerId, env.admobBannerId),
    admobInterstitialId: pick(config.admobInterstitialId, env.admobInterstitialId),
    customScriptUrl: pick(config.customScriptUrl, env.customScriptUrl),
  };
}

/** The two top-level delivery modes the Master switches between. */
export type DeliveryMode = "house-safe" | "provider";

export const DELIVERY_MODES: {
  id: DeliveryMode;
  label: string;
  hint: string;
}[] = [
  {
    id: "house-safe",
    label: "House-Safe Mode",
    hint:
      "The Archive promotes itself with clean brand-safe cards and a working Open action. No external ad code runs.",
  },
  {
    id: "provider",
    label: "Ad Provider Mode",
    hint:
      "Serves the AdSense / AdMob / custom provider units saved below, falling back to the house card when a unit cannot fill.",
  },
];

/**
 * Apply one delivery mode to the whole Ad Studio in a single intent.
 *
 * House-Safe forces every placement to the house card; Provider mode pushes
 * the selected provider mode (AdSense, AdMob or custom snippet) into every
 * placement. Per-placement overrides can still be tuned afterwards.
 */
export function applyDeliveryMode(
  config: AdConfig,
  mode: DeliveryMode,
  providerMode: Exclude<AdMode, "disabled" | "house-safe"> = "adsense-code",
): AdConfig {
  const placementMode: AdMode =
    mode === "house-safe" ? "house-safe" : providerMode;
  return {
    ...config,
    enabled: true,
    globalMode: placementMode,
    placements: config.placements.map((placement) => ({
      ...placement,
      enabled: true,
      mode: placementMode,
    })),
  };
}

/** Which top-level mode a saved config is effectively running. */
export function deliveryModeOf(config: AdConfig): DeliveryMode {
  const modes = config.placements.filter((p) => p.enabled).map((p) => p.mode);
  if (modes.length === 0) return "house-safe";
  return modes.every((mode) => mode === "house-safe")
    ? "house-safe"
    : "provider";
}

/** A placement only serves an ad when it is enabled and not disabled. */
export function placementIsLive(
  config: AdConfig,
  slot: AdSlotId,
): { live: boolean; placement: AdPlacementConfig } {
  const placement = placementOf(config, slot);
  const mode = placement.mode === "disabled" ? "disabled" : placement.mode;
  return { live: placement.enabled && mode !== "disabled", placement: { ...placement, mode } };
}

/** Normalise a config coming from the database (or the defaults). */
export function normalizeAdConfig(
  raw: Partial<AdConfig> | null | undefined,
): AdConfig {
  const merged: AdConfig = {
    ...DEFAULT_AD_CONFIG,
    ...(raw ?? {}),
    placements: AD_SLOTS.map((slot) => ({
      ...defaultPlacement(slot.id),
      ...((raw?.placements ?? []).find((p) => p?.slot === slot.id) ?? {}),
      slot: slot.id,
    })),
  };
  merged.freeDailyCap = Math.min(
    FREE_CAP_MAX,
    Math.max(FREE_CAP_MIN, Math.round(merged.freeDailyCap || FREE_CAP_DEFAULT)),
  );
  merged.proDailyCap = PRO_DAILY_CAP;
  merged.ultraDailyCap = ULTRA_DAILY_CAP;
  merged.proDailySkips = Math.max(0, Math.round(merged.proDailySkips ?? PRO_DAILY_SKIPS));
  merged.ultraDailySkips = Math.max(0, Math.round(merged.ultraDailySkips ?? ULTRA_DAILY_SKIPS));
  return merged;
}
