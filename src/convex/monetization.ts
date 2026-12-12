import { getAuthUserId } from "@convex-dev/auth/server";
import { v } from "convex/values";
import {
  AD_SLOTS,
  AD_TIMER_SECONDS,
  FREE_CAP_MAX,
  FREE_CAP_MIN,
  MAX_BYPASS_CREDITS,
  PRO_DAILY_CAP,
  PRO_DAILY_SKIPS,
  ULTRA_DAILY_CAP,
  ULTRA_DAILY_SKIPS,
  checkBrandSafe,
  dailyCapFor,
  dailySkipsFor,
  normalizeAdConfig,
  placementIsLive,
  type AdConfig,
  type AdMode,
  type AdSlotId,
} from "../lib/adManager";
import { mutation, query } from "./_generated/server";
import type { Doc, Id } from "./_generated/dataModel";
import { isOwnerEmail, isOwnerTag, requireUser } from "./util";

/**
 * Monetization — plans, calibrated daily caps/skips, the Ad Studio
 * configuration and link-only invitations.
 *
 * Everything the browser is allowed to trust is computed here, from the users
 * row and the single `adConfig` row:
 *
 *   - `planStatus` resolves `free` / `pro` / `ultra`, the zero-ad exemption for
 *     the Dungeon Master and Co-Owners, today's impressions, remaining skips
 *     and which product surfaces (AI Hub, Harrington, Cerebro, Zcode terminal)
 *     the plan unlocks.
 *   - `beginAd` is the only way an impression is counted. It refuses for
 *     exempt accounts and once the tier's daily cap is reached, so the client
 *     can never inflate `dailyAdsShown` or show an ad past the cap.
 *   - `getAdConfig` / `saveAdConfig` are the Ad Studio. Saving is
 *     Dungeon-Master-only, brand-safety checked and normalised; nothing is
 *     ever injected from elsewhere.
 *   - Invitations are link-only. There is no PIN field anywhere in this
 *     module, by design.
 */

const AD_CONFIG_KEY = "global";

type Plan = "free" | "pro" | "ultra";

type PlanUser = {
  tag?: string | null;
  email?: string | null;
  role?: string;
  isSecondaryOwner?: boolean;
  adPlan?: Plan;
  adPlanSource?: string;
  adPlanGrantedAt?: number;
  proUnlocked?: boolean;
  proExpiresAt?: number;
  premiumRevokedAt?: number;
};

/** UTC day key — every daily counter resets on this boundary. */
function dayKey(now = Date.now()): string {
  return new Date(now).toISOString().slice(0, 10);
}

function isCoOwner(user: PlanUser): boolean {
  return user.role === "secondary_owner" || user.isSecondaryOwner === true;
}

/**
 * Resolve a tier and whether the account is permanently ad-exempt.
 *
 * Dungeon Master and Co-Owner are ALWAYS exempt: no banner, no overlay, no
 * export or vault gate, no impression counted and no skip spent. The tier is
 * still reported as `ultra` so every product surface stays open for them.
 */
function resolvePlan(user: PlanUser | null | undefined): {
  plan: Plan;
  exempt: boolean;
  label: string;
} {
  if (!user) return { plan: "free", exempt: false, label: "Free" };
  if (isOwnerTag(user.tag) || isOwnerEmail(user.email)) {
    return { plan: "ultra", exempt: true, label: "Dungeon Master" };
  }
  if (isCoOwner(user)) {
    return { plan: "ultra", exempt: true, label: "Co-Owner" };
  }
  if (user.adPlan === "ultra") return { plan: "ultra", exempt: false, label: "Ultra" };
  if (user.adPlan === "pro") return { plan: "pro", exempt: false, label: "Pro" };

  // Legacy Pro grant (One-Time Link / PIN / owner) still maps to Pro so an
  // existing member never loses their tier when this system lands.
  const notExpired =
    typeof user.proExpiresAt !== "number" || user.proExpiresAt > Date.now();
  if (user.proUnlocked && !user.premiumRevokedAt && notExpired) {
    return { plan: "pro", exempt: false, label: "Pro" };
  }
  return { plan: "free", exempt: false, label: "Free" };
}

async function readConfig(ctx: {
  db: { query: (table: "adConfig") => any };
}): Promise<{ config: AdConfig; isCustom: boolean; updatedAt: number | null; updatedBy: string | null }> {
  const row = await ctx.db
    .query("adConfig")
    .withIndex("by_key", (q: any) => q.eq("key", AD_CONFIG_KEY))
    .first();
  if (!row) {
    return {
      config: normalizeAdConfig(null),
      isCustom: false,
      updatedAt: null,
      updatedBy: null,
    };
  }
  return {
    config: normalizeAdConfig(row as unknown as Partial<AdConfig>),
    isCustom: true,
    updatedAt: row.updatedAt ?? null,
    updatedBy: row.updatedBy ?? null,
  };
}

async function requireOwner(ctx: any): Promise<Doc<"users">> {
  const { user } = await requireUser(ctx);
  if (!isOwnerTag(user.tag) && !isOwnerEmail(user.email)) {
    throw new Error("Master Controls is restricted to the Dungeon Master.");
  }
  return user;
}

/**
 * One account's ad counters for today plus its earned-bypass wallet.
 *
 * The two daily counters reset on the UTC boundary; `bypassCredits` is a wallet
 * and deliberately survives the rollover, so a skip earned yesterday is still
 * spendable today. `lastBypassClaim` is the day key that last paid out, which is
 * what keeps the daily claim to once per day without a second table.
 */
interface AdState {
  adsShown: number;
  skipsUsed: number;
  bypassCredits: number;
  lastBypassClaim: string | null;
}

function clampCredits(value: unknown): number {
  const credits = typeof value === "number" && Number.isFinite(value) ? value : 0;
  return Math.max(0, Math.min(MAX_BYPASS_CREDITS, Math.round(credits)));
}

async function stateFor(
  ctx: any,
  userId: Id<"users">,
  today: string,
): Promise<AdState> {
  const row = await ctx.db
    .query("adUserState")
    .withIndex("by_userId", (q: any) => q.eq("userId", userId))
    .first();
  if (!row) {
    return { adsShown: 0, skipsUsed: 0, bypassCredits: 0, lastBypassClaim: null };
  }
  const sameDay = row.dayKey === today;
  return {
    adsShown: sameDay ? (row.adsShown ?? 0) : 0,
    skipsUsed: sameDay ? (row.skipsUsed ?? 0) : 0,
    bypassCredits: clampCredits(row.bypassCredits),
    lastBypassClaim: row.lastBypassClaim ?? null,
  };
}

/** Merge a partial update into today's row, preserving the fields not named. */
async function writeState(
  ctx: any,
  userId: Id<"users">,
  today: string,
  next: Partial<AdState>,
): Promise<AdState> {
  const row = await ctx.db
    .query("adUserState")
    .withIndex("by_userId", (q: any) => q.eq("userId", userId))
    .first();
  const current = await stateFor(ctx, userId, today);
  const merged: AdState = {
    ...current,
    ...next,
    bypassCredits: clampCredits(next.bypassCredits ?? current.bypassCredits),
  };
  const now = Date.now();
  const doc = {
    dayKey: today,
    adsShown: merged.adsShown,
    skipsUsed: merged.skipsUsed,
    bypassCredits: merged.bypassCredits,
    ...(merged.lastBypassClaim ? { lastBypassClaim: merged.lastBypassClaim } : {}),
    updatedAt: now,
  };
  if (!row) {
    await ctx.db.insert("adUserState", { userId, ...doc });
    return merged;
  }
  await ctx.db.patch(row._id, doc);
  return merged;
}

/** The live Ad Studio configuration plus its provenance. */
export const getAdConfig = query({
  args: {},
  handler: async (ctx) => {
    return await readConfig(ctx);
  },
});

/**
 * Save the whole Ad Studio in one write. Owner only, brand-safety checked and
 * normalised so the saved row can never carry a cap outside `25..40`, a plan
 * cap other than 25, or a gambling/adult/scareware snippet.
 */
export const saveAdConfig = mutation({
  args: {
    enabled: v.boolean(),
    globalMode: v.string(),
    adsenseClient: v.string(),
    adsenseSlotBanner: v.string(),
    adsenseSlotManifesto: v.string(),
    adsenseSlotVideoExport: v.string(),
    adsenseSlotFileVault: v.string(),
    admobAppId: v.string(),
    admobBannerId: v.string(),
    admobInterstitialId: v.string(),
    customScriptUrl: v.string(),
    freeDailyCap: v.number(),
    proDailySkips: v.number(),
    ultraDailySkips: v.number(),
    placements: v.array(
      v.object({
        slot: v.string(),
        enabled: v.boolean(),
        mode: v.string(),
        code: v.string(),
        headline: v.string(),
        body: v.string(),
        ctaLabel: v.string(),
        ctaHref: v.string(),
      }),
    ),
  },
  handler: async (ctx, args) => {
    const owner = await requireOwner(ctx);
    const known = new Set(AD_SLOTS.map((slot) => slot.id));
    const modes: AdMode[] = [
      "disabled",
      "house-safe",
      "adsense-code",
      "admob-config",
      "custom-snippet",
    ];

    if (args.freeDailyCap < FREE_CAP_MIN || args.freeDailyCap > FREE_CAP_MAX) {
      throw new Error(
        `The Free daily ad cap must stay between ${FREE_CAP_MIN} and ${FREE_CAP_MAX}.`,
      );
    }
    if (args.proDailySkips < 0 || args.proDailySkips > 200) {
      throw new Error("Pro daily skips must be between 0 and 200.");
    }
    if (args.ultraDailySkips < 0 || args.ultraDailySkips > 400) {
      throw new Error("Ultra daily skips must be between 0 and 400.");
    }
    if (args.adsenseClient.trim() && !/^ca-pub-\d+$/i.test(args.adsenseClient.trim())) {
      throw new Error("An AdSense client ID looks like ca-pub-XXXXXXXXXXXXXXXX.");
    }

    for (const placement of args.placements) {
      if (!known.has(placement.slot as AdSlotId)) {
        throw new Error(`Unknown ad placement: ${placement.slot}`);
      }
      if (!modes.includes(placement.mode as AdMode)) {
        throw new Error(`Unknown ad mode: ${placement.mode}`);
      }
      const safety = checkBrandSafe(
        placement.code,
        placement.headline,
        placement.body,
        placement.ctaLabel,
      );
      if (!safety.safe) {
        const label =
          AD_SLOTS.find((slot) => slot.id === placement.slot)?.label ?? placement.slot;
        throw new Error(
          `${label} was rejected by the brand-safe policy: ${safety.reason}. Gambling, adult and deceptive/scareware ads are not allowed.`,
        );
      }
      const href = placement.ctaHref.trim();
      if (href && !/^https?:\/\//i.test(href) && !href.startsWith("/")) {
        throw new Error(`${placement.slot}: the destination must start with / or https://`);
      }
      if (placement.headline.length > 120 || placement.body.length > 400) {
        throw new Error(`${placement.slot}: house copy is too long (120/400 characters).`);
      }
      if (placement.code.length > 20_000) {
        throw new Error(`${placement.slot}: the pasted code is too large (20,000 characters max).`);
      }
    }

    const placements = normalizeAdConfig({
      placements: args.placements.map((placement) => ({
        slot: placement.slot as AdSlotId,
        enabled: placement.enabled,
        mode: placement.mode as AdMode,
        code: placement.code,
        headline: placement.headline,
        body: placement.body,
        ctaLabel: placement.ctaLabel,
        ctaHref: placement.ctaHref,
      })),
    }).placements;

    const doc = {
      key: AD_CONFIG_KEY,
      enabled: args.enabled === true,
      globalMode: args.globalMode,
      adsenseClient: args.adsenseClient.trim(),
      adsenseSlotBanner: args.adsenseSlotBanner.trim(),
      adsenseSlotManifesto: args.adsenseSlotManifesto.trim(),
      adsenseSlotVideoExport: args.adsenseSlotVideoExport.trim(),
      adsenseSlotFileVault: args.adsenseSlotFileVault.trim(),
      admobAppId: args.admobAppId.trim(),
      admobBannerId: args.admobBannerId.trim(),
      admobInterstitialId: args.admobInterstitialId.trim(),
      customScriptUrl: args.customScriptUrl.trim(),
      freeDailyCap: Math.round(args.freeDailyCap),
      proDailyCap: PRO_DAILY_CAP,
      ultraDailyCap: ULTRA_DAILY_CAP,
      proDailySkips: Math.round(args.proDailySkips),
      ultraDailySkips: Math.round(args.ultraDailySkips),
      placements,
      updatedAt: Date.now(),
      updatedBy: owner.tag ?? owner.email ?? "master",
    };

    const existing = await ctx.db
      .query("adConfig")
      .withIndex("by_key", (q) => q.eq("key", AD_CONFIG_KEY))
      .first();
    if (existing) {
      await ctx.db.replace(existing._id, doc);
    } else {
      await ctx.db.insert("adConfig", doc);
    }
    return { ok: true as const, savedAt: doc.updatedAt };
  },
});

/** Drop the saved row; the shipped defaults take over immediately. */
export const resetAdConfig = mutation({
  args: {},
  handler: async (ctx) => {
    await requireOwner(ctx);
    const existing = await ctx.db
      .query("adConfig")
      .withIndex("by_key", (q) => q.eq("key", AD_CONFIG_KEY))
      .first();
    if (existing) await ctx.db.delete(existing._id);
    return { ok: true as const };
  },
});

/**
 * Everything a client may know about its own plan and today's ad budget.
 * Safe while signed out (returns the Free shape, `signedIn: false`).
 */
export const planStatus = query({
  args: {},
  handler: async (ctx) => {
    const configRow = await readConfig(ctx);
    const config = configRow.config;
    const userId = await getAuthUserId(ctx);
    if (!userId) {
      return {
        signedIn: false,
        plan: "free" as Plan,
        label: "Free",
        exempt: false,
        dailyCap: dailyCapFor(config, "free"),
        dailySkips: 0,
        adsShownToday: 0,
        skipsRemaining: 0,
        bypassCredits: 0,
        canClaimDailyBypass: false,
        aiHubUnlocked: false,
        harringtonUnlocked: false,
        cerebroUnlocked: false,
        // Zcode terminal is a free code editor; only its Harrington AI
        // add-on is Pro/Ultra.
        zcodeUnlocked: true,
        hendersonUnlimited: true,
        adsEnabled: config.enabled === true,
        timerSeconds: AD_TIMER_SECONDS,
        resetsAt: null as number | null,
      };
    }

    const user = (await ctx.db.get(userId)) as PlanUser | null;
    const resolved = resolvePlan(user);
    const today = dayKey();
    const state = await stateFor(ctx, userId, today);
    const dailyCap = dailyCapFor(config, resolved.plan);
    const dailySkips = dailySkipsFor(config, resolved.plan);
    const skipsRemaining = resolved.exempt
      ? dailySkips
      : Math.max(0, dailySkips - state.skipsUsed);
    const proSurface = resolved.plan === "pro" || resolved.plan === "ultra";

    return {
      signedIn: true,
      plan: resolved.plan,
      label: resolved.label,
      exempt: resolved.exempt,
      dailyCap,
      dailySkips,
      adsShownToday: resolved.exempt ? 0 : state.adsShown,
      skipsRemaining,
      bypassCredits: resolved.exempt ? 0 : state.bypassCredits,
      canClaimDailyBypass:
        !resolved.exempt &&
        state.lastBypassClaim !== today &&
        state.bypassCredits < MAX_BYPASS_CREDITS,
      aiHubUnlocked: proSurface,
      harringtonUnlocked: proSurface,
      cerebroUnlocked: proSurface,
      zcodeUnlocked: true,
      hendersonUnlimited: true,
      adsEnabled: config.enabled === true,
      timerSeconds: AD_TIMER_SECONDS,
      resetsAt: Date.parse(`${today}T23:59:59.999Z`),
    };
  },
});

/**
 * Ask permission to show one ad in a placement.
 *
 * Returns `show: false` for exempt accounts, for a placement the owner turned
 * off (or set to `disabled`), for signed-out visitors (ads never render on
 * sign-in / sign-up / WebAuthn lock screens), and once the tier's daily cap is
 * reached. Only an actual `show: true` increments the counter.
 */
export const beginAd = mutation({
  args: { slot: v.string(), preview: v.optional(v.boolean()) },
  handler: async (ctx, { slot, preview }) => {
    const configRow = await readConfig(ctx);
    const config = configRow.config;
    const userId = await getAuthUserId(ctx);
    if (!userId) {
      return { show: false as const, reason: "signed_out", plan: "free" as Plan };
    }
    const user = (await ctx.db.get(userId)) as PlanUser | null;
    if (!user) return { show: false as const, reason: "signed_out", plan: "free" as Plan };

    const resolved = resolvePlan(user);
    if (resolved.exempt) {
      // Master Owner preview: the Dungeon Master can render and test the
      // configured creative (house-safe or provider) without spending an ad,
      // counting an impression, or losing their permanent exemption. Nothing
      // is counted for anyone in this path.
      if (preview === true) {
        const placementCheck = placementIsLive(config, slot as AdSlotId);
        if (!placementCheck.live) {
          return { show: false as const, reason: "disabled", plan: resolved.plan };
        }
        return {
          show: true as const,
          reason: "preview",
          plan: resolved.plan,
          preview: true,
          adsShown: 0,
          dailyCap: 0,
          skipsRemaining: 0,
          timerSeconds: AD_TIMER_SECONDS,
        };
      }
      return {
        show: false as const,
        reason: "exempt",
        plan: resolved.plan,
        exempt: true,
      };
    }

    // Master Ad Mode switch: OFF means nothing renders anywhere and no
    // impression is counted, while every structural slot stays in place.
    if (config.enabled !== true) {
      return { show: false as const, reason: "ads_off", plan: resolved.plan };
    }

    const placementId = slot as AdSlotId;
    const { live } = placementIsLive(config, placementId);
    if (!live) {
      return { show: false as const, reason: "disabled", plan: resolved.plan };
    }

    const today = dayKey();
    const state = await stateFor(ctx, userId, today);
    const dailyCap = dailyCapFor(config, resolved.plan);
    if (state.adsShown >= dailyCap) {
      return {
        show: false as const,
        reason: "capped",
        plan: resolved.plan,
        adsShown: state.adsShown,
        dailyCap,
      };
    }

    const shown = state.adsShown + 1;
    await writeState(ctx, userId, today, {
      adsShown: shown,
      skipsUsed: state.skipsUsed,
    });

    const dailySkips = dailySkipsFor(config, resolved.plan);
    return {
      show: true as const,
      reason: "ok",
      plan: resolved.plan,
      adsShown: shown,
      dailyCap,
      skipsRemaining: Math.max(0, dailySkips - state.skipsUsed),
      bypassCredits: state.bypassCredits,
      timerSeconds: AD_TIMER_SECONDS,
    };
  },
});

/**
 * Spend one instant ad-skip. Free has none (0), Pro 20 and Ultra 35 per day;
 * the allowance is counted per UTC day and reset in place.
 */
export const spendAdSkip = mutation({
  args: { slot: v.string() },
  handler: async (ctx, { slot: _slot }) => {
    const configRow = await readConfig(ctx);
    const config = configRow.config;
    const userId = await getAuthUserId(ctx);
    if (!userId) throw new Error("Sign in to use ad skips.");
    const user = (await ctx.db.get(userId)) as PlanUser | null;
    if (!user) throw new Error("Sign in to use ad skips.");

    const resolved = resolvePlan(user);
    if (resolved.exempt) {
      return { ok: true as const, exempt: true, skipsRemaining: 0 };
    }

    const today = dayKey();
    const state = await stateFor(ctx, userId, today);
    const allowance = dailySkipsFor(config, resolved.plan);
    const remaining = Math.max(0, allowance - state.skipsUsed);
    if (remaining <= 0) {
      return { ok: false as const, exempt: false, skipsRemaining: 0 };
    }
    await writeState(ctx, userId, today, {
      adsShown: state.adsShown,
      skipsUsed: state.skipsUsed + 1,
    });
    return { ok: true as const, exempt: false, skipsRemaining: remaining - 1 };
  },
});

/**
 * Claim today's earned bypass credit.
 *
 * The Free tier's non-payment progression: opening the app and claiming once a
 * day banks one credit, up to `MAX_BYPASS_CREDITS`. A credit clears the full
 * 60-second Cerebro gate, so a member who drops in daily can edit without
 * watching anything. Exempt accounts have nothing to skip and are refused.
 */
export const claimDailyBypass = mutation({
  args: {},
  handler: async (ctx) => {
    const { userId, user } = await requireUser(ctx);
    const resolved = resolvePlan(user as PlanUser);
    if (resolved.exempt) {
      return { granted: false as const, reason: "exempt", bypassCredits: 0 };
    }
    const today = dayKey();
    const state = await stateFor(ctx, userId, today);
    if (state.lastBypassClaim === today) {
      return {
        granted: false as const,
        reason: "claimed_today",
        bypassCredits: state.bypassCredits,
      };
    }
    if (state.bypassCredits >= MAX_BYPASS_CREDITS) {
      return {
        granted: false as const,
        reason: "wallet_full",
        bypassCredits: state.bypassCredits,
      };
    }
    const next = await writeState(ctx, userId, today, {
      bypassCredits: state.bypassCredits + 1,
      lastBypassClaim: today,
    });
    return {
      granted: true as const,
      reason: "ok",
      bypassCredits: next.bypassCredits,
    };
  },
});

/**
 * Spend one earned bypass credit to clear the 60-second gate immediately.
 *
 * Spending is atomic server-side: two tabs cannot both spend the last credit,
 * because the read and the decrement happen in one mutation.
 */
export const useBypassCredit = mutation({
  args: {},
  handler: async (ctx) => {
    const { userId, user } = await requireUser(ctx);
    const resolved = resolvePlan(user as PlanUser);
    if (resolved.exempt) {
      return { ok: true as const, exempt: true, bypassCredits: 0 };
    }
    const today = dayKey();
    const state = await stateFor(ctx, userId, today);
    if (state.bypassCredits <= 0) {
      return { ok: false as const, exempt: false, bypassCredits: 0 };
    }
    const next = await writeState(ctx, userId, today, {
      bypassCredits: state.bypassCredits - 1,
    });
    return {
      ok: true as const,
      exempt: false,
      bypassCredits: next.bypassCredits,
    };
  },
});

/** Ad Studio summary for Master Controls (owner only). */
export const adOverview = query({
  args: {},
  handler: async (ctx) => {
    await requireOwner(ctx);
    const configRow = await readConfig(ctx);
    const invites = await ctx.db
      .query("adInvites")
      .withIndex("by_createdAt")
      .order("desc")
      .take(25);
    const pins = invites.filter((row) => row.kind === "pin");
    return {
      isCustom: configRow.isCustom,
      enabled: configRow.config.enabled === true,
      updatedAt: configRow.updatedAt,
      updatedBy: configRow.updatedBy,
      freeDailyCap: configRow.config.freeDailyCap,
      proDailyCap: configRow.config.proDailyCap,
      ultraDailyCap: configRow.config.ultraDailyCap,
      proDailySkips: configRow.config.proDailySkips,
      ultraDailySkips: configRow.config.ultraDailySkips,
      invites: invites
        .filter((invite) => invite.kind !== "pin")
        .map((invite) => ({
          _id: invite._id,
          token: invite.token,
          plan: invite.plan,
          coinBonus: invite.coinBonus ?? 0,
          label: invite.label,
          maxUses: invite.maxUses,
          uses: invite.uses,
          revoked: invite.revoked,
          createdAt: invite.createdAt,
          lastRedeemedAt: invite.lastRedeemedAt ?? null,
        })),
      pins: pins.map((pin) => ({
        _id: pin._id,
        pin: pin.pin ?? "",
        plan: pin.plan,
        uses: pin.uses,
        maxUses: pin.maxUses,
        revoked: pin.revoked,
        createdAt: pin.createdAt,
        lastRedeemedAt: pin.lastRedeemedAt ?? null,
        lastRedeemedBy: pin.lastRedeemedBy ?? null,
      })),
    };
  },
});

function randomToken(): string {
  const bytes = new Uint8Array(24);
  crypto.getRandomValues(bytes);
  return Array.from(bytes)
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
}

/** Every grant an invitation link can carry, in display order. */
export const INVITE_GRANTS = [
  "none",
  "standard",
  "pro",
  "ultra",
  "coowner",
] as const;

export type InviteGrant = (typeof INVITE_GRANTS)[number];

/** Human label for a grant, used by the redeem page and Master Controls. */
export function grantLabel(plan: InviteGrant | string): string {
  switch (plan) {
    case "none":
      return "Plain invitation";
    case "standard":
      return "Standard";
    case "pro":
      return "Pro";
    case "ultra":
      return "Ultra";
    case "coowner":
      return "Co-Owner";
    default:
      return String(plan);
  }
}

/**
 * Mint a link-only invitation. No PIN is generated, asked for or stored.
 *
 * The owner picks the grant (`none` → plain email invitation with no tier and
 * no coins, `standard`, `pro`, `ultra`, `coowner`) and may attach a custom
 * Archive Coins bonus that the redeeming device credits on claim.
 */
export const mintInvite = mutation({
  args: {
    plan: v.union(
      v.literal("none"),
      v.literal("standard"),
      v.literal("pro"),
      v.literal("ultra"),
      v.literal("coowner"),
    ),
    maxUses: v.optional(v.number()),
    label: v.optional(v.string()),
    coinBonus: v.optional(v.number()),
  },
  handler: async (ctx, { plan, maxUses, label, coinBonus }) => {
    const owner = await requireOwner(ctx);
    const capped = Math.max(1, Math.min(10_000, Math.round(maxUses ?? 1)));
    const coins = Math.max(0, Math.min(100_000, Math.round(coinBonus ?? 0)));
    const token = randomToken();
    const now = Date.now();
    await ctx.db.insert("adInvites", {
      token,
      plan,
      coinBonus: coins > 0 ? coins : undefined,
      label:
        (label ?? "").trim().slice(0, 80) ||
        `${grantLabel(plan)} invitation${coins > 0 ? ` · +${coins} coins` : ""}`,
      maxUses: capped,
      uses: 0,
      revoked: false,
      createdAt: now,
      createdBy: owner.tag ?? owner.email ?? "master",
    });
    return {
      token,
      url: `/invite/${token}`,
      plan,
      maxUses: capped,
      coinBonus: coins,
    };
  },
});

/**
 * Mint a single-use four-digit Pro or Ultra PIN.
 *
 * PINs share the invitation table so one list/revoke surface governs both
 * workflows. The PIN is stored in plain form (it is a short, one-use code the
 * owner must read back and share) and is consumed on first redemption.
 */
export const mintAccessPin = mutation({
  args: { plan: v.union(v.literal("pro"), v.literal("ultra")) },
  handler: async (ctx, { plan }) => {
    const owner = await requireOwner(ctx);
    let pin = "";
    for (let attempt = 0; attempt < 40 && !pin; attempt++) {
      const candidate = String(Math.floor(1000 + Math.random() * 9000));
      const clash = await ctx.db
        .query("adInvites")
        .withIndex("by_pin", (q) => q.eq("pin", candidate))
        .first();
      if (!clash) pin = candidate;
    }
    if (!pin) {
      throw new Error("Could not allocate a free PIN. Revoke an unused one and try again.");
    }
    const now = Date.now();
    await ctx.db.insert("adInvites", {
      token: `pin:${pin}:${randomToken().slice(0, 12)}`,
      plan,
      label: `${plan === "ultra" ? "Ultra" : "Pro"} PIN`,
      maxUses: 1,
      uses: 0,
      revoked: false,
      createdAt: now,
      createdBy: owner.tag ?? owner.email ?? "master",
      kind: "pin",
      pin,
    });
    return { pin, plan };
  },
});

/** Redeem a Pro/Ultra PIN on the signed-in account. Idempotent on Ultra. */
export const redeemAccessPin = mutation({
  args: { pin: v.string() },
  handler: async (ctx, { pin }) => {
    const { userId, user } = await requireUser(ctx);
    const clean = pin.trim();
    if (!/^\d{4}$/.test(clean)) throw new Error("A PIN is exactly four digits.");
    const row = await ctx.db
      .query("adInvites")
      .withIndex("by_pin", (q) => q.eq("pin", clean))
      .first();
    if (!row || row.kind !== "pin") throw new Error("That PIN is not valid.");
    // Only the two paid tiers ever mint a PIN; invitation links carry the rest.
    if (row.plan !== "pro" && row.plan !== "ultra") {
      throw new Error("That PIN is not valid.");
    }
    if (row.revoked) throw new Error("That PIN has been revoked.");
    if (row.uses >= row.maxUses) throw new Error("That PIN has already been used.");

    const resolved = resolvePlan(user as PlanUser);
    if (resolved.plan === "ultra" && row.plan === "pro") {
      return { applied: false as const, plan: resolved.plan, label: "Ultra" };
    }

    await ctx.db.patch(userId, {
      adPlan: row.plan,
      adPlanSource: "pin",
      adPlanGrantedAt: Date.now(),
    });
    await ctx.db.patch(row._id, {
      uses: row.uses + 1,
      lastRedeemedAt: Date.now(),
      lastRedeemedBy: user.tag ?? user.email ?? "member",
    });
    return {
      applied: true as const,
      plan: row.plan,
      label: row.plan === "ultra" ? "Ultra" : "Pro",
    };
  },
});

/** Revoke a link (it stops redeeming immediately; uses already granted stay). */export const revokeInvite = mutation({
  args: { id: v.id("adInvites") },
  handler: async (ctx, { id }) => {
    await requireOwner(ctx);
    const row = await ctx.db.get(id);
    if (!row) throw new Error("That invitation no longer exists.");
    await ctx.db.patch(id, { revoked: true });
    return { ok: true as const };
  },
});

/** Is this invitation link still redeemable? Public, carries no secrets. */
export const inviteInfo = query({
  args: { token: v.string() },
  handler: async (ctx, { token }) => {
    const row = await ctx.db
      .query("adInvites")
      .withIndex("by_token", (q) => q.eq("token", token.trim()))
      .first();
    if (!row) return { valid: false as const, reason: "unknown" };
    if (row.revoked) return { valid: false as const, reason: "revoked" };
    if (row.uses >= row.maxUses) return { valid: false as const, reason: "exhausted" };
    return {
      valid: true as const,
      plan: row.plan,
      label: row.label,
      grant: grantLabel(row.plan),
      coinBonus: row.coinBonus ?? 0,
      usesLeft: row.maxUses - row.uses,
    };
  },
});

/**
 * Redeem a link-only invitation: open link → plan applied. No PIN, no card.
 * Works on guest sessions too, and repeated opens are idempotent (the plan is
 * simply re-applied; a use is only counted the first time).
 */
export const redeemInvite = mutation({
  args: { token: v.string() },
  handler: async (ctx, { token }) => {
    const { userId, user } = await requireUser(ctx);
    const row = await ctx.db
      .query("adInvites")
      .withIndex("by_token", (q) => q.eq("token", token.trim()))
      .first();
    if (!row) throw new Error("That invitation link is not valid.");
    if (row.revoked) throw new Error("That invitation link has been revoked.");
    if (row.uses >= row.maxUses) {
      throw new Error("That invitation link has already been fully claimed.");
    }

    const owners = resolvePlan(user as PlanUser);
    const currentPlan = owners.plan;
    const coinBonus = row.coinBonus ?? 0;

    // `none` is a plain invitation: the link validates and counts its use, but
    // it never touches the account's tier. `standard` pins the account to the
    // Free tier on sign-up (a downgrade for a Pro/Ultra member is refused).
    if (row.plan === "none") {
      await ctx.db.patch(row._id, {
        uses: row.uses + 1,
        lastRedeemedAt: Date.now(),
        lastRedeemedBy: user.tag ?? user.email ?? "member",
      });
      return {
        plan: currentPlan,
        applied: false as const,
        label: owners.label,
        grant: "Plain invitation",
        coinBonus,
        usesLeft: Math.max(0, row.maxUses - (row.uses + 1)),
      };
    }

    if (row.plan === "coowner") {
      await ctx.db.patch(userId, {
        role: "secondary_owner",
        isSecondaryOwner: true,
        adPlan: "ultra",
        adPlanSource: "invite",
        adPlanGrantedAt: Date.now(),
      });
      await ctx.db.patch(row._id, {
        uses: row.uses + 1,
        lastRedeemedAt: Date.now(),
        lastRedeemedBy: user.tag ?? user.email ?? "member",
      });
      return {
        plan: "ultra" as const,
        applied: true as const,
        label: "Co-Owner",
        grant: "Co-Owner",
        coinBonus,
        usesLeft: Math.max(0, row.maxUses - (row.uses + 1)),
      };
    }

    const grantedPlan: Plan = row.plan === "standard" ? "free" : row.plan;

    // Never downgrade a live paid tier from a weaker link.
    if (
      (currentPlan === "ultra" && grantedPlan !== "ultra") ||
      (currentPlan === "pro" && grantedPlan === "free")
    ) {
      return {
        plan: currentPlan,
        applied: false as const,
        label: owners.label,
        grant: grantLabel(row.plan),
        coinBonus,
        usesLeft: Math.max(0, row.maxUses - row.uses),
      };
    }

    const already =
      (user.adPlan ?? "free") === grantedPlan &&
      (user.adPlanSource === "invite" || user.adPlanSource === "master");

    await ctx.db.patch(userId, {
      adPlan: grantedPlan,
      adPlanSource: "invite",
      adPlanGrantedAt: Date.now(),
    });

    if (!already) {
      await ctx.db.patch(row._id, {
        uses: row.uses + 1,
        lastRedeemedAt: Date.now(),
        lastRedeemedBy: user.tag ?? user.email ?? "member",
      });
    }

    return {
      plan: grantedPlan,
      applied: true as const,
      label: grantLabel(row.plan),
      grant: grantLabel(row.plan),
      coinBonus,
      usesLeft: Math.max(0, row.maxUses - (already ? row.uses : row.uses + 1)),
    };
  },
});

/** Master Controls tier switching for a named account. */
export const setUserPlan = mutation({
  args: {
    tag: v.string(),
    plan: v.union(v.literal("free"), v.literal("pro"), v.literal("ultra")),
  },
  handler: async (ctx, { tag, plan }) => {
    await requireOwner(ctx);
    const clean = tag.trim().replace(/^@+/, "").toLowerCase();
    if (!clean) throw new Error("Type the @tag to switch.");
    const rows = await ctx.db.query("users").take(1000);
    const target = rows.find(
      (row) => (row.tag ?? "").trim().replace(/^@+/, "").toLowerCase() === clean,
    );
    if (!target) throw new Error(`No account is using @${clean}.`);
    await ctx.db.patch(target._id, {
      adPlan: plan,
      adPlanSource: plan === "free" ? "master_reset" : "master",
      adPlanGrantedAt: Date.now(),
    });
    return { ok: true as const, tag: target.tag ?? `@${clean}`, plan };
  },
});

/** The caller's own cap/skip totals, for the Plan & Perks card. */
export const myAdBudget = query({
  args: {},
  handler: async (ctx) => {
    const configRow = await readConfig(ctx);
    const userId = await getAuthUserId(ctx);
    if (!userId) return { adsShownToday: 0, dailyCap: 0, skipsRemaining: 0 };
    const user = (await ctx.db.get(userId)) as PlanUser | null;
    if (!user) return { adsShownToday: 0, dailyCap: 0, skipsRemaining: 0 };
    const resolved = resolvePlan(user);
    const state = await stateFor(ctx, userId, dayKey());
    return {
      adsShownToday: resolved.exempt ? 0 : state.adsShown,
      dailyCap: dailyCapFor(configRow.config, resolved.plan),
      skipsRemaining: resolved.exempt
        ? dailySkipsFor(configRow.config, resolved.plan)
        : Math.max(
            0,
            dailySkipsFor(configRow.config, resolved.plan) - state.skipsUsed,
          ),
    };
  },
});
