/**
 * Archive Coins, streaks, tier pricing and the Dungeon Master ledger.
 *
 * One device-local, account-keyed economy store. Everything is persisted to
 * `localStorage["archive.economy.v1"]` and every value read back is sanitised,
 * so a hand-edited or corrupted entry degrades to a clean default instead of
 * crashing a screen.
 *
 * Rules implemented here (single source of truth for the UI):
 *   - Daily login grant: +50 coins, once per local calendar day.
 *   - No monthly / 30-day streak reward: the daily grant is the whole
 *     allocation. (`STREAK_GIFT_REWARD` survives only as a display constant
 *     for older ledgers; nothing awards it any more.)
 *   - Tier pricing for Henderson AI, Archive AI, Harrington AI and Notepad saves.
 *   - Dungeon Master: unlimited coins, grant/deduct any amount to any account.
 *   - Cerebro Mystery Box: 100-coin send, then a 50/50 roll (+100 / -50).
 */

export type CoinTier = "standard" | "pro" | "ultra" | "ultra-pro";

export type CoinKind =
  | "daily-login"
  | "streak-gift"
  | "ai"
  | "notepad"
  | "mystery-box"
  | "dm-grant"
  | "dm-deduct"
  | "invite"
  | "learn"
  | "reading"
  | "download";

export interface CoinEntry {
  id: string;
  at: number;
  kind: CoinKind;
  /** Signed change applied to the balance. */
  amount: number;
  balanceAfter: number;
  note: string;
  /** Who caused the change (tag), for Dungeon Master actions. */
  actor?: string;
}

export interface MysteryBoxRecord {
  id: string;
  at: number;
  toTag: string;
  outcome: "win" | "lose";
  delta: number;
}

export interface DmAction {
  id: string;
  at: number;
  actor: string;
  target: string;
  mode: "gift" | "deduct";
  amount: number;
  note: string;
}

export interface AccountCoins {
  balance: number;
  /** Ad Tokens bought with coins (Standard): 2 tokens skip 1 ad. */
  ledger: CoinEntry[];
  /** Local day key (YYYY-MM-DD) of the last daily-login grant. */
  lastDailyClaim: string | null;
  streakDays: number;
  longestStreak: number;
  /** Local day key of the last day counted toward the streak. */
  lastStreakDate: string | null;
  /** How many 30-day gifts this account has been awarded. */
  streakGifts: number;
  /** Feature id → local day key it was paid for (daily unlimited use). */
  dailyCharges: Record<string, string>;
  boxes: MysteryBoxRecord[];
  adTokens: number;
}

interface EconomyState {
  version: 1;
  accounts: Record<string, AccountCoins>;
  dmActions: DmAction[];
}

export const DAILY_LOGIN_REWARD = 50;
export const STREAK_GIFT_REWARD = 500;
export const STREAK_LENGTH = 30;
export const MYSTERY_BOX_COST = 100;
export const MYSTERY_BOX_WIN = 100;
export const MYSTERY_BOX_LOSS = 50;
export const LEDGER_LIMIT = 200;

export type AiFeature = "henderson" | "archive" | "harrington";

/** Daily unlimited-use prices, per tier. 0 = free. */
export const AI_DAILY_PRICE: Record<AiFeature, Record<CoinTier, number>> = {
  henderson: { standard: 20, pro: 10, ultra: 5, "ultra-pro": 0 },
  archive: { standard: 5, pro: 0, ultra: 0, "ultra-pro": 0 },
  harrington: { standard: 50, pro: 20, ultra: 10, "ultra-pro": 0 },
};

/**
 * Henderson AI is free for guest sessions: a visitor who only ever entered
 * through the guest gate is never charged for it. Standard, Pro and Ultra keep
 * the prices above untouched.
 */
export function aiPriceFor(
  feature: AiFeature,
  tier: CoinTier,
  guest = false,
): number {
  if (guest && feature === "henderson") return 0;
  return AI_DAILY_PRICE[feature][tier];
}

/**
 * Every download of a Grid file costs this, on every tier. The Dungeon Master
 * keeps unlimited coins, so `spendCoins` never deducts from them.
 */
export const GRID_DOWNLOAD_PRICE = 25;

/** Coins charged per saved note. */
export const NOTEPAD_PRICE: Record<CoinTier, number> = {
  standard: 10,
  pro: 5,
  ultra: 5,
  "ultra-pro": 5,
};

export const AI_FEATURE_LABEL: Record<AiFeature, string> = {
  henderson: "Henderson AI",
  archive: "Archive AI",
  harrington: "Harrington AI",
};

export const TIER_LABEL: Record<CoinTier, string> = {
  standard: "Standard",
  pro: "Pro",
  ultra: "Ultra",
  "ultra-pro": "Ultra Pro",
};

import { isOwnerTag } from "@/lib/owner";

export function isDungeonMasterTag(tag: string | null | undefined): boolean {
  return isOwnerTag(tag);
}

const STORAGE_KEY = "archive.economy.v1";
const listeners = new Set<() => void>();

/** Stable empty account so `useSyncExternalStore` snapshots never thrash. */
const EMPTY_ACCOUNT: AccountCoins = Object.freeze({
  balance: 0,
  ledger: [],
  lastDailyClaim: null,
  streakDays: 0,
  longestStreak: 0,
  lastStreakDate: null,
  streakGifts: 0,
  dailyCharges: {},
  boxes: [],
  adTokens: 0,
}) as AccountCoins;

export function accountKey(tag: string | null | undefined): string {
  const clean = (tag ?? "").trim().replace(/^@+/, "").toLowerCase();
  return clean || "local";
}

function freshAccount(startingBalance = 0): AccountCoins {
  return {
    balance: startingBalance,
    ledger: [],
    lastDailyClaim: null,
    streakDays: 0,
    longestStreak: 0,
    lastStreakDate: null,
    streakGifts: 0,
    dailyCharges: {},
    boxes: [],
    adTokens: 0,
  };
}

function num(value: unknown, fallback = 0): number {
  const n = typeof value === "number" ? value : Number(value);
  return Number.isFinite(n) ? n : fallback;
}

function sanitizeAccount(raw: unknown): AccountCoins {
  if (!raw || typeof raw !== "object") return freshAccount();
  const src = raw as Partial<AccountCoins>;
  const ledger = Array.isArray(src.ledger)
    ? src.ledger
        .filter((entry): entry is CoinEntry => !!entry && typeof entry === "object")
        .map((entry) => ({
          id: String(entry.id ?? crypto.randomUUID()),
          at: num(entry.at, Date.now()),
          kind: (entry.kind ?? "daily-login") as CoinKind,
          amount: num(entry.amount),
          balanceAfter: num(entry.balanceAfter),
          note: String(entry.note ?? ""),
          actor: typeof entry.actor === "string" ? entry.actor : undefined,
        }))
        .slice(0, LEDGER_LIMIT)
    : [];
  const dailyCharges: Record<string, string> = {};
  if (src.dailyCharges && typeof src.dailyCharges === "object") {
    for (const [key, value] of Object.entries(src.dailyCharges)) {
      if (typeof value === "string") dailyCharges[key] = value;
    }
  }
  const boxes = Array.isArray(src.boxes)
    ? src.boxes
        .filter((box): box is MysteryBoxRecord => !!box && typeof box === "object")
        .map((box) => ({
          id: String(box.id ?? crypto.randomUUID()),
          at: num(box.at, Date.now()),
          toTag: String(box.toTag ?? ""),
          outcome: box.outcome === "win" ? ("win" as const) : ("lose" as const),
          delta: num(box.delta),
        }))
        .slice(0, LEDGER_LIMIT)
    : [];
  return {
    balance: Math.max(0, Math.round(num(src.balance))),
    ledger,
    lastDailyClaim:
      typeof src.lastDailyClaim === "string" ? src.lastDailyClaim : null,
    streakDays: Math.max(0, Math.round(num(src.streakDays))),
    longestStreak: Math.max(0, Math.round(num(src.longestStreak))),
    lastStreakDate:
      typeof src.lastStreakDate === "string" ? src.lastStreakDate : null,
    streakGifts: Math.max(0, Math.round(num(src.streakGifts))),
    dailyCharges,
    boxes,
    adTokens: Math.max(0, Math.round(num(src.adTokens))),
  };
}

function sanitizeState(raw: unknown): EconomyState {
  if (!raw || typeof raw !== "object") {
    return { version: 1, accounts: {}, dmActions: [] };
  }
  const src = raw as Partial<EconomyState>;
  const accounts: Record<string, AccountCoins> = {};
  if (src.accounts && typeof src.accounts === "object") {
    for (const [key, value] of Object.entries(src.accounts)) {
      accounts[key] = sanitizeAccount(value);
    }
  }
  const dmActions = Array.isArray(src.dmActions)
    ? src.dmActions
        .filter((a): a is DmAction => !!a && typeof a === "object")
        .map((a) => ({
          id: String(a.id ?? crypto.randomUUID()),
          at: num(a.at, Date.now()),
          actor: String(a.actor ?? ""),
          target: String(a.target ?? ""),
          mode: a.mode === "deduct" ? ("deduct" as const) : ("gift" as const),
          amount: num(a.amount),
          note: String(a.note ?? ""),
        }))
        .slice(0, LEDGER_LIMIT)
    : [];
  return { version: 1, accounts, dmActions };
}

function load(): EconomyState {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return { version: 1, accounts: {}, dmActions: [] };
    return sanitizeState(JSON.parse(raw));
  } catch {
    return { version: 1, accounts: {}, dmActions: [] };
  }
}

let state: EconomyState = load();

function persist() {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch {
    /* private mode / quota — the in-memory economy keeps working */
  }
}

function emit() {
  for (const fn of listeners) {
    try {
      fn();
    } catch {
      /* ignore */
    }
  }
}

export function subscribeEconomy(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export function getAccount(tag: string | null | undefined): AccountCoins {
  const key = accountKey(tag);
  return state.accounts[key] ?? EMPTY_ACCOUNT;
}

export function getBalance(tag: string | null | undefined): number {
  return getAccount(tag).balance;
}

export function getDmActions(): DmAction[] {
  return state.dmActions;
}

/** Local calendar day key. Date rollover-safe (never UTC). */
export function dayKey(at: number = Date.now()): string {
  const d = new Date(at);
  const month = `${d.getMonth() + 1}`.padStart(2, "0");
  const day = `${d.getDate()}`.padStart(2, "0");
  return `${d.getFullYear()}-${month}-${day}`;
}

function dayDiff(from: string, to: string): number {
  const start = new Date(`${from}T00:00:00`);
  const end = new Date(`${to}T00:00:00`);
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) return 0;
  return Math.round((end.getTime() - start.getTime()) / 86_400_000);
}

function mutateAccount(
  tag: string | null | undefined,
  mutate: (account: AccountCoins) => AccountCoins,
): AccountCoins {
  const key = accountKey(tag);
  const current = state.accounts[key] ?? freshAccount();
  const next = mutate({ ...current });
  state.accounts[key] = next;
  persist();
  emit();
  return next;
}

function pushLedger(
  account: AccountCoins,
  entry: Omit<CoinEntry, "id" | "at" | "balanceAfter">,
): AccountCoins {
  const ledger: CoinEntry[] = [
    {
      id: crypto.randomUUID(),
      at: Date.now(),
      balanceAfter: account.balance,
      ...entry,
    },
    ...account.ledger,
  ].slice(0, LEDGER_LIMIT);
  return { ...account, ledger };
}

/** Ad Tokens: 1 coin each, and two tokens skip one ad. */
export const AD_TOKEN_PRICE = 1;
export const TOKENS_PER_SKIP = 2;

export interface AdTokenResult {
  ok: boolean;
  balance: number;
  tokens: number;
  reason?: string;
}

/** Buy a custom quantity of Ad Tokens at 1 Archive Coin each. */
export function buyAdTokens(
  tag: string | null | undefined,
  quantity: number,
): AdTokenResult {
  const account = getAccount(tag);
  const count = Math.floor(num(quantity));
  if (!Number.isFinite(count) || count < 1 || count > 10_000) {
    return {
      ok: false,
      balance: account.balance,
      tokens: account.adTokens,
      reason: "Enter a whole number between 1 and 10000",
    };
  }
  const cost = count * AD_TOKEN_PRICE;
  if (!isDungeonMasterTag(tag) && account.balance < cost) {
    return {
      ok: false,
      balance: account.balance,
      tokens: account.adTokens,
      reason: `Need ${cost - account.balance} more Archive Coins`,
    };
  }
  const next = mutateAccount(tag, (current) => {
    const updated = {
      ...current,
      balance: isDungeonMasterTag(tag)
        ? current.balance
        : current.balance - cost,
      adTokens: current.adTokens + count,
    };
    return pushLedger(updated, {
      kind: "ai" as CoinKind,
      amount: isDungeonMasterTag(tag) ? 0 : -cost,
      note: `${count} Ad Tokens · ${Math.floor(count / TOKENS_PER_SKIP)} ad skips`,
    });
  });
  return { ok: true, balance: next.balance, tokens: next.adTokens };
}

/** Spend two Ad Tokens for one instant ad skip. */
export function spendAdSkipTokens(tag: string | null | undefined): AdTokenResult {
  const account = getAccount(tag);
  if (isDungeonMasterTag(tag)) {
    return { ok: true, balance: account.balance, tokens: account.adTokens };
  }
  if (account.adTokens < TOKENS_PER_SKIP) {
    return {
      ok: false,
      balance: account.balance,
      tokens: account.adTokens,
      reason: `You need ${TOKENS_PER_SKIP} Ad Tokens to skip an ad`,
    };
  }
  const next = mutateAccount(tag, (current) =>
    pushLedger(
      { ...current, adTokens: current.adTokens - TOKENS_PER_SKIP },
      {
        kind: "ai" as CoinKind,
        amount: 0,
        note: `${TOKENS_PER_SKIP} Ad Tokens → 1 ad skip`,
      },
    ),
  );
  return { ok: true, balance: next.balance, tokens: next.adTokens };
}

export interface DailyClaimResult {
  claimed: boolean;
  amount: number;
  streakGift: number;
  streakDays: number;
  nextGiftIn: number;
  balance: number;
}

/**
 * Grant the once-per-day login reward (+50) and advance the streak. Calling it
 * again on the same local day is a no-op, so a remount or a second tab can
 * never double-claim.
 */
export function claimDailyLogin(tag: string | null | undefined): DailyClaimResult {
  const today = dayKey();
  const account = getAccount(tag);
  if (account.lastDailyClaim === today) {
    return {
      claimed: false,
      amount: 0,
      streakGift: 0,
      streakDays: account.streakDays,
      nextGiftIn: STREAK_LENGTH - (account.streakDays % STREAK_LENGTH),
      balance: account.balance,
    };
  }

  let streakGift = 0;
  const next = mutateAccount(tag, (account) => {
    // Streak math: consecutive day extends it, a gap resets it, and the same
    // day is never counted twice.
    let streakDays = account.streakDays;
    if (account.lastStreakDate === today) {
      streakDays = account.streakDays;
    } else if (
      account.lastStreakDate &&
      dayDiff(account.lastStreakDate, today) === 1
    ) {
      streakDays = account.streakDays + 1;
    } else {
      streakDays = 1;
    }

    let updated: AccountCoins = {
      ...account,
      streakDays,
      longestStreak: Math.max(account.longestStreak, streakDays),
      lastStreakDate: today,
      lastDailyClaim: today,
      balance: account.balance + DAILY_LOGIN_REWARD,
    };
    updated = pushLedger(updated, {
      kind: "daily-login",
      amount: DAILY_LOGIN_REWARD,
      note: `Daily login · streak day ${streakDays}`,
    });

    // NO MONTHLY STREAK REWARD. Coin allocation is simply 50 Archive Coins per
    // day; a long streak is a visit counter in the ledger, never a bonus. The
    // 30-day gift that used to pay 500 coins here was removed on purpose, and
    // `streakGift` is fixed at 0 so no caller can promise one.
    return updated;
  });

  return {
    claimed: true,
    amount: DAILY_LOGIN_REWARD,
    streakGift,
    streakDays: next.streakDays,
    nextGiftIn: 0,
    balance: next.balance,
  };
}

export interface SpendResult {
  ok: boolean;
  balance: number;
  reason?: string;
}

export function creditCoins(
  tag: string | null | undefined,
  amount: number,
  kind: CoinKind,
  note: string,
  actor?: string,
): SpendResult {
  const value = Math.round(num(amount));
  if (!Number.isFinite(value) || value === 0) {
    return { ok: false, balance: getBalance(tag), reason: "Enter an amount first" };
  }
  const next = mutateAccount(tag, (account) => {
    const updated = { ...account, balance: Math.max(0, account.balance + value) };
    return pushLedger(updated, { kind, amount: value, note, actor });
  });
  return { ok: true, balance: next.balance };
}

export function spendCoins(
  tag: string | null | undefined,
  amount: number,
  kind: CoinKind,
  note: string,
): SpendResult {
  // The Dungeon Master holds unlimited coins: never block, never deduct.
  if (isDungeonMasterTag(tag)) {
    return { ok: true, balance: Number.POSITIVE_INFINITY };
  }
  const value = Math.round(num(amount));
  if (value <= 0) {
    return { ok: false, balance: getBalance(tag), reason: "Nothing to charge" };
  }
  const account = getAccount(tag);
  if (account.balance < value) {
    return {
      ok: false,
      balance: account.balance,
      reason: `Need ${value - account.balance} more Archive Coins`,
    };
  }
  const next = mutateAccount(tag, (current) => {
    const updated = { ...current, balance: current.balance - value };
    return pushLedger(updated, { kind, amount: -value, note });
  });
  return { ok: true, balance: next.balance };
}

/**
 * Charge one Grid file download. Every tier pays the same 25 coins; the
 * balance check, the deduction and the ledger entry all run through
 * `spendCoins`, so the counter can never drift from the store.
 */
export function chargeGridDownload(
  tag: string | null | undefined,
  fileName: string,
): SpendResult {
  return spendCoins(
    tag,
    GRID_DOWNLOAD_PRICE,
    "download",
    `Grid download · ${fileName}`,
  );
}

export interface DailyChargeResult {
  ok: boolean;
  charged: number;
  free: boolean;
  balance: number;
  reason?: string;
}

/**
 * Charge a feature's daily unlimited-use fee, at most once per local day.
 * Free tiers (price 0) are recorded but never deducted.
 */
export function chargeDailyFeature(
  tag: string | null | undefined,
  feature: AiFeature,
  tier: CoinTier,
  guest = false,
): DailyChargeResult {
  // The Dungeon Master holds unlimited coins: free daily access, no deduction.
  if (isDungeonMasterTag(tag)) {
    const next = mutateAccount(tag, (current) => ({
      ...current,
      dailyCharges: { ...current.dailyCharges, [feature]: dayKey() },
    }));
    return { ok: true, charged: 0, free: true, balance: next.balance };
  }
  const price = aiPriceFor(feature, tier, guest);
  const today = dayKey();
  const account = getAccount(tag);
  if (account.dailyCharges[feature] === today) {
    return { ok: true, charged: 0, free: price === 0, balance: account.balance };
  }
  if (price === 0) {
    const next = mutateAccount(tag, (current) => ({
      ...current,
      dailyCharges: { ...current.dailyCharges, [feature]: today },
    }));
    return { ok: true, charged: 0, free: true, balance: next.balance };
  }
  if (account.balance < price) {
    return {
      ok: false,
      charged: 0,
      free: false,
      balance: account.balance,
      reason: `${AI_FEATURE_LABEL[feature]} costs ${price} Archive Coins today — you need ${
        price - account.balance
      } more.`,
    };
  }
  const next = mutateAccount(tag, (current) => {
    const updated = {
      ...current,
      balance: current.balance - price,
      dailyCharges: { ...current.dailyCharges, [feature]: today },
    };
    return pushLedger(updated, {
      kind: "ai",
      amount: -price,
      note: `${AI_FEATURE_LABEL[feature]} · daily unlimited (${TIER_LABEL[tier]})`,
    });
  });
  return { ok: true, charged: price, free: false, balance: next.balance };
}

/** Charge one note save at the account's tier price. */
export function chargeNoteSave(
  tag: string | null | undefined,
  tier: CoinTier,
): DailyChargeResult {
  // The Dungeon Master holds unlimited coins: free saves, no deduction.
  if (isDungeonMasterTag(tag)) {
    return { ok: true, charged: 0, free: true, balance: Number.POSITIVE_INFINITY };
  }
  const price = NOTEPAD_PRICE[tier];
  const account = getAccount(tag);
  if (account.balance < price) {
    return {
      ok: false,
      charged: 0,
      free: false,
      balance: account.balance,
      reason: `Saving a note costs ${price} Archive Coins — you need ${
        price - account.balance
      } more.`,
    };
  }
  const next = mutateAccount(tag, (current) => {
    const updated = { ...current, balance: current.balance - price };
    return pushLedger(updated, {
      kind: "notepad",
      amount: -price,
      note: `Notepad save (${TIER_LABEL[tier]})`,
    });
  });
  return { ok: true, charged: price, free: false, balance: next.balance };
}

export interface MysteryBoxResult {
  ok: boolean;
  reason?: string;
  outcome?: "win" | "lose";
  delta?: number;
  balance?: number;
}

/**
 * Send a 100-coin Mystery Box and resolve it immediately with a 50/50 roll.
 *
 * The sender pays the 100-coin price. The receiver's balance then moves by
 * +100 (win) or -50 (lose) — never below zero — and both sides get a ledger
 * row so the result is auditable.
 */
export function sendMysteryBox(
  fromTag: string | null | undefined,
  toTag: string,
): MysteryBoxResult {
  const target = (toTag ?? "").trim();
  if (!target) return { ok: false, reason: "Pick someone to send the box to" };
  const dmSender = isDungeonMasterTag(fromTag);
  const account = getAccount(fromTag);
  if (!dmSender && account.balance < MYSTERY_BOX_COST) {
    return {
      ok: false,
      reason: `A Mystery Box costs ${MYSTERY_BOX_COST} Archive Coins — you need ${
        MYSTERY_BOX_COST - account.balance
      } more.`,
    };
  }

  const outcome: "win" | "lose" = Math.random() < 0.5 ? "win" : "lose";
  const delta = outcome === "win" ? MYSTERY_BOX_WIN : -MYSTERY_BOX_LOSS;
  const boxId = crypto.randomUUID();

  // 1. Charge the sender (the Dungeon Master sends for free).
  const sender = dmSender
    ? getAccount(fromTag)
    : mutateAccount(fromTag, (current) => {
        const updated = { ...current, balance: current.balance - MYSTERY_BOX_COST };
        return pushLedger(updated, {
          kind: "mystery-box",
          amount: -MYSTERY_BOX_COST,
          note: `Mystery Box sent to ${target}`,
        });
      });

  // 2. Resolve the roll on the receiver's balance.
  mutateAccount(target, (current) => {
    const updated = {
      ...current,
      balance: Math.max(0, current.balance + delta),
      boxes: [
        {
          id: boxId,
          at: Date.now(),
          toTag: target,
          outcome,
          delta,
        },
        ...current.boxes,
      ].slice(0, LEDGER_LIMIT),
    };
    return pushLedger(updated, {
      kind: "mystery-box",
      amount: delta,
      note:
        outcome === "win"
          ? `Mystery Box opened — +${MYSTERY_BOX_WIN} coins`
          : `Mystery Box opened — ${MYSTERY_BOX_LOSS} coins lost`,
    });
  });

  return { ok: true, outcome, delta, balance: sender.balance };
}

export interface DmAdjustResult {
  ok: boolean;
  balance?: number;
  reason?: string;
}

/**
 * Dungeon Master grant/deduct. The DM holds unlimited coins, so the DM balance
 * is never touched; the target account moves and the action is logged.
 */
export function dungeonMasterAdjust(input: {
  actor: string;
  target: string;
  mode: "gift" | "deduct";
  amount: number | string;
  note?: string;
  /** When true, a deduction may push the target below zero. */
  allowOverdraft?: boolean;
}): DmAdjustResult {
  const target = (input.target ?? "").trim().replace(/^@+/, "");
  if (!target) return { ok: false, reason: "Enter the target @tag" };
  const parsed =
    typeof input.amount === "string" ? Number(input.amount.trim()) : input.amount;
  if (!Number.isFinite(parsed)) {
    return { ok: false, reason: "Amount must be a number" };
  }
  const amount = Math.round(parsed * 100) / 100;
  if (amount <= 0) return { ok: false, reason: "Amount must be greater than zero" };

  const signed = input.mode === "gift" ? amount : -amount;
  const note =
    (input.note ?? "").trim() ||
    (input.mode === "gift" ? "Dungeon Master gift" : "Dungeon Master deduction");

  const account = getAccount(target);
  if (
    input.mode === "deduct" &&
    !input.allowOverdraft &&
    account.balance < amount
  ) {
    return {
      ok: false,
      reason: `That account only holds ${account.balance} coins`,
    };
  }

  const next = mutateAccount(target, (current) => {
    const raw = Math.round((current.balance + signed) * 100) / 100;
    const balance =
      input.mode === "deduct" && !input.allowOverdraft
        ? Math.max(0, raw)
        : raw;
    const updated = { ...current, balance };
    return pushLedger(updated, {
      kind: input.mode === "gift" ? "dm-grant" : "dm-deduct",
      amount: signed,
      note,
      actor: input.actor,
    });
  });

  state.dmActions = [
    {
      id: crypto.randomUUID(),
      at: Date.now(),
      actor: input.actor,
      target: `@${target}`,
      mode: input.mode,
      amount,
      note,
    },
    ...state.dmActions,
  ].slice(0, LEDGER_LIMIT);
  persist();
  emit();

  return { ok: true, balance: next.balance };
}

/** Every profile on this device that has an economy record. */
export function listEconomyAccounts(): { key: string; account: AccountCoins }[] {
  return Object.entries(state.accounts)
    .map(([key, account]) => ({ key, account }))
    .sort((a, b) => b.account.balance - a.account.balance);
}

// ── Workspace → Learn ─────────────────────────────────────────────────────
// The Learn experience is a daily pass: 20 Archive Coins unlock Morse code and
// Chess for the rest of the local day. Learning progress itself is permanent
// (`src/lib/learn.ts`) — the pass only gates access, never data.

export const LEARN_PASS_PRICE = 20;
export const LEARN_PASS_FEATURE = "learn";

export interface LearnPassResult {
  ok: boolean;
  /** True when the account already holds today's pass (nothing charged). */
  already: boolean;
  charged: number;
  balance: number;
  reason?: string;
}

/** Does this account hold the Learn pass for the current local day? */
export function learnPassActive(tag: string | null | undefined): boolean {
  return getAccount(tag).dailyCharges[LEARN_PASS_FEATURE] === dayKey();
}

/**
 * Buy today's Learn pass for 20 Archive Coins.
 *
 * Idempotent per local day: a second click costs nothing. The Dungeon Master
 * always holds unlimited coins, so their pass is free and never deducted.
 */
export function unlockLearnPass(tag: string | null | undefined): LearnPassResult {
  const account = getAccount(tag);
  if (account.dailyCharges[LEARN_PASS_FEATURE] === dayKey()) {
    return {
      ok: true,
      already: true,
      charged: 0,
      balance: account.balance,
    };
  }
  if (isDungeonMasterTag(tag)) {
    const next = mutateAccount(tag, (current) => ({
      ...current,
      dailyCharges: { ...current.dailyCharges, [LEARN_PASS_FEATURE]: dayKey() },
    }));
    return { ok: true, already: false, charged: 0, balance: next.balance };
  }
  if (account.balance < LEARN_PASS_PRICE) {
    return {
      ok: false,
      already: false,
      charged: 0,
      balance: account.balance,
      reason: `The Learn pass costs ${LEARN_PASS_PRICE} Archive Coins — you need ${
        LEARN_PASS_PRICE - account.balance
      } more.`,
    };
  }
  const next = mutateAccount(tag, (current) => {
    const updated = {
      ...current,
      balance: current.balance - LEARN_PASS_PRICE,
      dailyCharges: { ...current.dailyCharges, [LEARN_PASS_FEATURE]: dayKey() },
    };
    return pushLedger(updated, {
      kind: "learn",
      amount: -LEARN_PASS_PRICE,
      note: "Workspace Learn · daily pass",
    });
  });
  return {
    ok: true,
    already: false,
    charged: LEARN_PASS_PRICE,
    balance: next.balance,
  };
}

// ── Hawkins Archive · daily reading pass ──────────────────────────────────
// 5 Archive Coins unlock unlimited reading across every book in Hawkins
// Archive for the rest of the local day. Reading progress and the books
// themselves are unaffected — the pass only gates opening a book.

export const READING_PASS_PRICE = 5;
export const READING_PASS_FEATURE = "hawkins-reading";

export interface ReadingPassResult {
  ok: boolean;
  /** True when the account already holds today's pass (nothing charged). */
  already: boolean;
  charged: number;
  balance: number;
  reason?: string;
}

/** Does this account hold today's Hawkins Archive reading pass? */
export function readingPassActive(tag: string | null | undefined): boolean {
  return getAccount(tag).dailyCharges[READING_PASS_FEATURE] === dayKey();
}

/**
 * Buy today's Hawkins Archive reading pass for 5 Archive Coins.
 *
 * Idempotent per local day: a second click costs nothing. The Dungeon Master
 * holds unlimited coins, so their pass is free and never deducted.
 */
export function unlockReadingPass(
  tag: string | null | undefined,
): ReadingPassResult {
  const account = getAccount(tag);
  if (account.dailyCharges[READING_PASS_FEATURE] === dayKey()) {
    return {
      ok: true,
      already: true,
      charged: 0,
      balance: account.balance,
    };
  }
  if (isDungeonMasterTag(tag)) {
    const next = mutateAccount(tag, (current) => ({
      ...current,
      dailyCharges: {
        ...current.dailyCharges,
        [READING_PASS_FEATURE]: dayKey(),
      },
    }));
    return { ok: true, already: false, charged: 0, balance: next.balance };
  }
  if (account.balance < READING_PASS_PRICE) {
    return {
      ok: false,
      already: false,
      charged: 0,
      balance: account.balance,
      reason: `Today's reading pass costs ${READING_PASS_PRICE} Archive Coins — you need ${
        READING_PASS_PRICE - account.balance
      } more.`,
    };
  }
  const next = mutateAccount(tag, (current) => {
    const updated = {
      ...current,
      balance: current.balance - READING_PASS_PRICE,
      dailyCharges: {
        ...current.dailyCharges,
        [READING_PASS_FEATURE]: dayKey(),
      },
    };
    return pushLedger(updated, {
      kind: "reading",
      amount: -READING_PASS_PRICE,
      note: "Hawkins Archive · daily reading pass",
    });
  });
  return {
    ok: true,
    already: false,
    charged: READING_PASS_PRICE,
    balance: next.balance,
  };
}
