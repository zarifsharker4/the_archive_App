import { v } from "convex/values";
import { mutation, query } from "./_generated/server";
import type { Doc } from "./_generated/dataModel";
import {
  isOwnerEmail,
  isOwnerTag,
  requireUser,
  resolveUserByTag,
} from "./util";

/**
 * Archive Coins, Ad Tokens, tiers, streaks and gifts.
 *
 * The economy is server-authoritative: the browser never writes a balance. Every
 * change goes through one of these mutations, which re-checks the session,
 * validates the amount and appends a `coinLedger` row in the same transaction.
 *
 * Tiers mirror `monetization.planStatus`:
 *   Standard (Free) · Pro · Ultra      (Dungeon Master / Co-Owner = Ultra)
 *
 * ── Rates ─────────────────────────────────────────────────────────────────
 * Daily login   Standard 50 · Pro 100 · Ultra 100
 * Ad Tokens     Standard only: 1 coin = 1 token, 2 tokens = 1 skipped ad
 *               Pro / Ultra: unlimited ad skips, no tokens needed
 * Archive AI    Standard 5 · Pro free · Ultra free (20-minute session window)
 * Henderson AI  Standard 20 · Pro 10 · Ultra 5
 * Harrington AI Standard 50 · Pro 20 · Ultra 10
 * 30-day streak Standard/Pro/Ultra: +500 bonus, once per completed month
 */

export type EconomyTier = "standard" | "pro" | "ultra";

export interface CoinRates {
  archive: number;
  henderson: number;
  harrington: number;
}

const DAILY_COINS: Record<EconomyTier, number> = {
  standard: 50,
  pro: 100,
  ultra: 100,
};

const AI_RATES: Record<EconomyTier, CoinRates> = {
  standard: { archive: 5, henderson: 20, harrington: 50 },
  pro: { archive: 0, henderson: 10, harrington: 20 },
  ultra: { archive: 0, henderson: 5, harrington: 10 },
};

export const MONTHLY_STREAK_DAYS = 30;
export const MONTHLY_STREAK_BONUS = 500;
/** An AI session is charged at most once per 20 minutes per assistant. */
export const AI_SESSION_WINDOW_MS = 20 * 60 * 1000;
/** Ad Tokens: two tokens skip one ad. */
export const TOKENS_PER_SKIP = 2;
const MAX_TOKEN_PURCHASE = 10_000;
const MAX_ADJUST = 1_000_000;

export const GIFT_CATALOG = [
  { id: "bread", label: "Bread / Roti (রুটি)", emoji: "🍞" },
  { id: "banana", label: "Banana (কলা)", emoji: "🍌" },
  { id: "rose", label: "Rose", emoji: "🌹" },
  { id: "coin-pouch", label: "Coin pouch", emoji: "💰" },
  { id: "star", label: "Lucky star", emoji: "⭐" },
] as const;

export const GIFT_CAPTION = "Sent by Mystery Box or Gift — we don't know why";

function dayKey(now = Date.now()): string {
  return new Date(now).toISOString().slice(0, 10);
}

function previousDayKey(day: string): string {
  const date = new Date(`${day}T00:00:00.000Z`);
  date.setUTCDate(date.getUTCDate() - 1);
  return date.toISOString().slice(0, 10);
}

export function tierOf(user: Doc<"users">): EconomyTier {
  if (isOwnerTag(user.tag) || isOwnerEmail(user.email)) return "ultra";
  if (user.role === "secondary_owner" || user.isSecondaryOwner === true) {
    return "ultra";
  }
  if (user.adPlan === "ultra") return "ultra";
  if (user.adPlan === "pro") return "pro";
  const notExpired =
    typeof user.proExpiresAt !== "number" || user.proExpiresAt > Date.now();
  if (user.proUnlocked && !user.premiumRevokedAt && notExpired) return "pro";
  return "standard";
}

function isDungeonMaster(user: Doc<"users">): boolean {
  return (
    isOwnerTag(user.tag) ||
    isOwnerEmail(user.email) ||
    user.role === "master_owner"
  );
}

async function rowFor(ctx: { db: any }, ownerId: any) {
  return await ctx.db
    .query("economy")
    .withIndex("by_owner", (q: any) => q.eq("ownerId", ownerId))
    .first();
}

async function ensureRow(ctx: { db: any }, ownerId: any) {
  const existing = await rowFor(ctx, ownerId);
  if (existing) return existing;
  const id = await ctx.db.insert("economy", {
    ownerId,
    coins: 0,
    adTokens: 0,
    streak: 0,
    longestStreak: 0,
    updatedAt: Date.now(),
  });
  return (await ctx.db.get(id))!;
}

async function logCoin(
  ctx: { db: any },
  ownerId: any,
  amount: number,
  kind: string,
  note?: string,
) {
  await ctx.db.insert("coinLedger", {
    ownerId,
    amount,
    kind,
    ...(note ? { note } : {}),
    createdAt: Date.now(),
  });
}

/** Everything the Coin hub, Settings → Streak and the AI Hub need. */
export const wallet = query({
  args: {},
  handler: async (ctx) => {
    const user = await (async () => {
      try {
        return (await requireUser(ctx)).user;
      } catch {
        return null;
      }
    })();

    if (!user) {
      return {
        signedIn: false as const,
        tier: "standard" as EconomyTier,
        tierLabel: "Standard (Free)",
        unlimited: false,
        coins: 0,
        adTokens: 0,
        adTokensAffordable: 0,
        tokensPerSkip: TOKENS_PER_SKIP,
        unlimitedAdSkips: false,
        dailyAllowance: DAILY_COINS.standard,
        rates: AI_RATES.standard,
        streak: 0,
        longestStreak: 0,
        claimedToday: false,
        canClaimToday: false,
        daysToMonthly: MONTHLY_STREAK_DAYS,
        monthlyGiftAvailable: false,
        monthlyGiftClaimedAt: null as string | null,
      };
    }

    const tier = tierOf(user);
    const row = await rowFor(ctx, user._id);
    const today = dayKey();
    const streak = row?.streak ?? 0;
    const claimedToday = row?.lastDailyClaim === today;
    const unlimited = isDungeonMaster(user);

    return {
      signedIn: true as const,
      tier,
      tierLabel:
        unlimited && tier === "ultra"
          ? isDungeonMaster(user)
            ? "Dungeon Master (unlimited)"
            : "Ultra"
          : tier === "ultra"
            ? "Ultra"
            : tier === "pro"
              ? "Pro"
              : "Standard (Free)",
      unlimited,
      coins: row?.coins ?? 0,
      adTokens: row?.adTokens ?? 0,
      adTokensAffordable: row?.coins ?? 0,
      tokensPerSkip: TOKENS_PER_SKIP,
      unlimitedAdSkips: tier !== "standard",
      dailyAllowance: DAILY_COINS[tier],
      rates: AI_RATES[tier],
      streak,
      longestStreak: row?.longestStreak ?? 0,
      claimedToday,
      canClaimToday: !claimedToday,
      daysToMonthly:
        streak === 0 ? MONTHLY_STREAK_DAYS : MONTHLY_STREAK_DAYS - (streak % MONTHLY_STREAK_DAYS),
      monthlyGiftAvailable:
        streak > 0 &&
        streak % MONTHLY_STREAK_DAYS === 0 &&
        row?.lastMonthlyGift !== dayKey(),
      monthlyGiftClaimedAt: row?.lastMonthlyGift ?? null,
    };
  },
});

/**
 * Daily login reward. +50 Standard, +100 Pro/Ultra, once per UTC day, plus the
 * +500 gift on every completed 30-day streak. Calling it twice in a day is a
 * no-op, never an error, so the client can call it on every mount.
 */
export const claimDaily = mutation({
  args: {},
  handler: async (ctx) => {
    const { userId, user } = await requireUser(ctx);
    const tier = tierOf(user);
    const today = dayKey();
    const row = await ensureRow(ctx, userId);

    if (row.lastDailyClaim === today) {
      return {
        granted: 0,
        alreadyClaimed: true,
        streak: row.streak,
        coins: row.coins,
        adTokens: row.adTokens,
        bonus: 0,
        monthlyGift: false,
      };
    }

    // A streak survives only if yesterday was claimed; otherwise it restarts.
    const streak =
      row.lastDailyClaim === previousDayKey(today) ? row.streak + 1 : 1;
    const allowance = DAILY_COINS[tier];
    const monthlyGift = streak % MONTHLY_STREAK_DAYS === 0;
    const bonus = monthlyGift ? MONTHLY_STREAK_BONUS : 0;
    const granted = allowance + bonus;

    await ctx.db.patch(row._id, {
      coins: row.coins + granted,
      streak,
      longestStreak: Math.max(row.longestStreak, streak),
      lastDailyClaim: today,
      ...(monthlyGift ? { lastMonthlyGift: today } : {}),
      updatedAt: Date.now(),
    });
    await logCoin(ctx, userId, allowance, "daily_login", `${tier} daily login`);
    if (bonus > 0) {
      await logCoin(ctx, userId, bonus, "streak_30_day", "30-day streak gift");
    }

    return {
      granted,
      alreadyClaimed: false,
      streak,
      coins: row.coins + granted,
      adTokens: row.adTokens,
      bonus,
      monthlyGift,
    };
  },
});

/** Buy Ad Tokens at 1 coin per token (Standard accounts). */
export const buyAdTokens = mutation({
  args: { quantity: v.number() },
  handler: async (ctx, { quantity }) => {
    const { userId, user } = await requireUser(ctx);
    const tier = tierOf(user);
    const row = await ensureRow(ctx, userId);

    if (tier !== "standard") {
      return {
        ok: false as const,
        error: "Pro and Ultra include unlimited ad skips — no tokens needed.",
        coins: row.coins,
        adTokens: row.adTokens,
      };
    }
    const count = Math.floor(quantity);
    if (!Number.isFinite(count) || count < 1 || count > MAX_TOKEN_PURCHASE) {
      return {
        ok: false as const,
        error: `Enter a whole number between 1 and ${MAX_TOKEN_PURCHASE}.`,
        coins: row.coins,
        adTokens: row.adTokens,
      };
    }
    if (row.coins < count) {
      return {
        ok: false as const,
        error: `Not enough Archive Coins — ${count} tokens cost ${count} coins.`,
        coins: row.coins,
        adTokens: row.adTokens,
      };
    }

    await ctx.db.patch(row._id, {
      coins: row.coins - count,
      adTokens: row.adTokens + count,
      updatedAt: Date.now(),
    });
    await logCoin(ctx, userId, -count, "ad_token_purchase", `${count} Ad Tokens`);

    return {
      ok: true as const,
      coins: row.coins - count,
      adTokens: row.adTokens + count,
      skips: Math.floor((row.adTokens + count) / TOKENS_PER_SKIP),
    };
  },
});

/** Spend two Ad Tokens to skip one ad (Standard accounts). */
export const skipAdWithTokens = mutation({
  args: {},
  handler: async (ctx) => {
    const { userId, user } = await requireUser(ctx);
    const tier = tierOf(user);
    if (tier !== "standard") {
      return {
        ok: true as const,
        unlimited: true,
        skipped: true,
        adTokens: 0,
        skipsRemaining: Number.POSITIVE_INFINITY,
      };
    }
    const row = await ensureRow(ctx, userId);
    if (row.adTokens < TOKENS_PER_SKIP) {
      return {
        ok: false as const,
        unlimited: false,
        skipped: false,
        adTokens: row.adTokens,
        error: `You need ${TOKENS_PER_SKIP} Ad Tokens to skip an ad.`,
      };
    }
    await ctx.db.patch(row._id, {
      adTokens: row.adTokens - TOKENS_PER_SKIP,
      updatedAt: Date.now(),
    });
    await logCoin(ctx, userId, 0, "ad_skip", "2 Ad Tokens → 1 ad skip");
    return {
      ok: true as const,
      unlimited: false,
      skipped: true,
      adTokens: row.adTokens - TOKENS_PER_SKIP,
      skipsRemaining: Math.floor((row.adTokens - TOKENS_PER_SKIP) / TOKENS_PER_SKIP),
    };
  },
});

/**
 * Charge an AI Hub session. Free for Pro/Ultra on Archive AI; Standard pays its
 * tier rate once per 20-minute window. Re-opening the same assistant inside the
 * window is free, and an unaffordable session is refused with a clear message
 * rather than leaving the balance negative.
 */
export const chargeAiSession = mutation({
  args: {
    assistant: v.union(
      v.literal("archive"),
      v.literal("henderson"),
      v.literal("harrington"),
    ),
  },
  handler: async (ctx, { assistant }) => {
    const { userId, user } = await requireUser(ctx);
    const tier = tierOf(user);
    const row = await ensureRow(ctx, userId);
    const cost = AI_RATES[tier][assistant];
    const now = Date.now();
    const last = row.aiLastCharged?.[assistant] ?? 0;

    if (now - last < AI_SESSION_WINDOW_MS) {
      return {
        ok: true as const,
        charged: 0,
        coins: row.coins,
        cost,
        windowOpen: true,
        tier,
        bonus: false,
      };
    }
    if (row.coins < cost) {
      return {
        ok: false as const,
        charged: 0,
        coins: row.coins,
        cost,
        windowOpen: false,
        tier,
        error: `This session costs ${cost} Archive Coins — you have ${row.coins}.`,
      };
    }

    await ctx.db.patch(row._id, {
      coins: row.coins - cost,
      aiLastCharged: { ...(row.aiLastCharged ?? {}), [assistant]: now },
      updatedAt: now,
    });
    if (cost > 0) {
      await logCoin(ctx, userId, -cost, "ai_session", `${assistant} · 20-minute session`);
    }
    return {
      ok: true as const,
      charged: cost,
      coins: row.coins - cost,
      cost,
      windowOpen: false,
      tier,
      bonus: false,
    };
  },
});

/** The signed-in account's ledger, newest first. */
export const ledger = query({
  args: { limit: v.optional(v.number()) },
  handler: async (ctx, { limit }) => {
    const { userId } = await requireUser(ctx);
    const rows = await ctx.db
      .query("coinLedger")
      .withIndex("by_owner", (q) => q.eq("ownerId", userId))
      .order("desc")
      .take(Math.min(100, Math.max(1, Math.floor(limit ?? 25))));
    return rows;
  },
});

/**
 * Dungeon Master coin adjustment: grant or deduct any whole amount on any
 * account, with a reason, logged on both the target's ledger and the response.
 * The Master's own balance is unlimited, so the adjustment never needs funding.
 */
export const masterAdjust = mutation({
  args: {
    tag: v.string(),
    amount: v.number(),
    reason: v.optional(v.string()),
  },
  handler: async (ctx, { tag, amount, reason }) => {
    const { user } = await requireUser(ctx);
    if (!isDungeonMaster(user)) {
      return { ok: false as const, error: "Dungeon Master only." };
    }

    const clean = tag.trim();
    if (!clean) return { ok: false as const, error: "Enter a @tag." };

    const target = await resolveUserByTag(ctx.db, clean);
    if (!target) {
      return { ok: false as const, error: `No account found for ${clean}.` };
    }
    if (!Number.isFinite(amount) || !Number.isInteger(amount) || amount === 0) {
      return {
        ok: false as const,
        error: "Enter a non-zero whole number (positive grants, negative deducts).",
      };
    }
    if (Math.abs(amount) > MAX_ADJUST) {
      return {
        ok: false as const,
        error: `The largest single adjustment is ${MAX_ADJUST.toLocaleString()} coins.`,
      };
    }

    const row = await ensureRow(ctx, target._id);
    const next = row.coins + amount;
    if (next < 0) {
      return {
        ok: false as const,
        error: `${target.tag ?? clean} only has ${row.coins} coins — a deduction of ${Math.abs(
          amount,
        )} would go negative.`,
      };
    }

    await ctx.db.patch(row._id, { coins: next, updatedAt: Date.now() });
    await logCoin(
      ctx,
      target._id,
      amount,
      amount > 0 ? "dm_grant" : "dm_deduct",
      reason?.trim() || (amount > 0 ? "Dungeon Master grant" : "Dungeon Master deduction"),
    );

    return {
      ok: true as const,
      tag: target.tag ?? clean,
      amount,
      coins: next,
      by: user.tag ?? "Dungeon Master",
      at: Date.now(),
    };
  },
});

/** Recent Dungeon Master adjustments across every account. */
export const masterAdjustments = query({
  args: {},
  handler: async (ctx) => {
    const { user } = await requireUser(ctx);
    if (!isDungeonMaster(user)) return [];
    const rows = await ctx.db.query("coinLedger").order("desc").take(200);
    const adjustments = rows
      .filter((row) => row.kind === "dm_grant" || row.kind === "dm_deduct")
      .slice(0, 25);
    // Resolve each target's current @tag for the audit list.
    return await Promise.all(
      adjustments.map(async (row) => {
        const target = await ctx.db.get(row.ownerId);
        return { ...row, tag: target?.tag ?? "unknown" };
      }),
    );
  },
});

/** Send a gift (bread/roti, banana/কলা, …) with an optional message. */
export const sendGift = mutation({
  args: {
    toTag: v.string(),
    gift: v.string(),
    message: v.optional(v.string()),
  },
  handler: async (ctx, { toTag, gift, message }) => {
    const { userId, user } = await requireUser(ctx);
    const target = await resolveUserByTag(ctx.db, toTag.trim());
    if (!target) {
      return { ok: false as const, error: `No account found for ${toTag.trim()}.` };
    }
    if (target._id === userId) {
      return { ok: false as const, error: "You cannot send a gift to yourself." };
    }
    const entry = GIFT_CATALOG.find((item) => item.id === gift);
    if (!entry) {
      return { ok: false as const, error: "Pick a gift from the catalog." };
    }
    const note = (message ?? "").trim().slice(0, 280);

    await ctx.db.insert("gifts", {
      fromId: userId,
      fromTag: user.tag ?? "@member",
      toId: target._id,
      toTag: target.tag ?? toTag.trim(),
      gift: entry.id,
      ...(note ? { message: note } : {}),
      caption: GIFT_CAPTION,
      createdAt: Date.now(),
    });

    return { ok: true as const, gift: entry.id, to: target.tag ?? toTag.trim() };
  },
});

/** Gifts received by the signed-in account, newest first. */
export const giftsInbox = query({
  args: {},
  handler: async (ctx) => {
    try {
      const { userId } = await requireUser(ctx);
      return await ctx.db
        .query("gifts")
        .withIndex("by_recipient", (q) => q.eq("toId", userId))
        .order("desc")
        .take(30);
    } catch {
      return [];
    }
  },
});

/** Gifts the signed-in account has sent. */
export const giftsSent = query({
  args: {},
  handler: async (ctx) => {
    try {
      const { userId } = await requireUser(ctx);
      return await ctx.db
        .query("gifts")
        .withIndex("by_sender", (q) => q.eq("fromId", userId))
        .order("desc")
        .take(30);
    } catch {
      return [];
    }
  },
});
