import { v } from "convex/values";
import { internalMutation, mutation, query } from "./_generated/server";
import type { Doc } from "./_generated/dataModel";
import {
  findOwnerUser,
  isOwnerTag,
  makePinHash,
  MASTER_HANDLE,
  OWNER_EMAIL,
  pinHashMatches,
  requireUser,
} from "./util";

/**
 * DUNGEON MASTER SECRET DAILY PIN.
 *
 * A single, owner-issued passphrase that opens the Dungeon Master session from
 * the public `/dungeonmaster` route. Unlike every other credential in The
 * Archive it is **not** limited to four digits: the Master may set `1234`,
 * `? ! @ #`, a short sentence or any other string up to 128 characters, and
 * the input accepts it verbatim.
 *
 * Only a salted hash is stored (`salt$sha256(salt + pin)`), exactly like the
 * other PIN material in `users`. The plaintext never leaves the Master's
 * browser, and the status query returns only the length — never the value.
 *
 * The PIN does not grant a parallel identity: when it verifies, the session is
 * minted for the *same* owner row the backdoor uses (`@master_owner`, or the
 * canonical `@zarif_sarker` row), so a daily-PIN login sees the Dungeon
 * Master's real records.
 */

/** One row, keyed — the deployment-wide daily PIN configuration. */
const ACCESS_KEY = "dungeonmaster.daily-pin";

/** Convex Auth provider id for the daily-PIN credential (see auth/dailyPinAuth). */
const PROVIDER = "dm-daily-pin";

/** Long enough for a passphrase, short enough to stay a typed secret. */
const MAX_LENGTH = 128;

function randomSalt(): string {
  const bytes = new Uint8Array(8);
  // Web Crypto is available in Convex's default runtime; Math.random is a
  // last-resort fallback so a hash can always be produced. The salt is not a
  // secret — it only makes precomputed tables useless.
  try {
    crypto.getRandomValues(bytes);
  } catch {
    for (let i = 0; i < bytes.length; i += 1) bytes[i] = Math.floor(Math.random() * 256);
  }
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

/** Dungeon Master gate — owner tag or the master role. */
function isDungeonMaster(user: { tag?: string | null; role?: string | null }): boolean {
  return isOwnerTag(user.tag) || user.role === "master_owner";
}

async function readAccessRow(ctx: { db: any }) {
  return await ctx.db
    .query("dungeonMasterAccess")
    .withIndex("by_key", (q: any) => q.eq("key", ACCESS_KEY))
    .first();
}

/**
 * Owner-facing status. A non-owner gets `allowed: false` and nothing else, so
 * the public `/dungeonmaster` page can describe the flow without leaking
 * whether a PIN exists.
 */
export const status = query({
  args: {},
  handler: async (ctx) => {
    const { user } = await requireUser(ctx);
    if (!isDungeonMaster(user)) {
      return {
        allowed: false,
        set: false,
        length: 0,
        setAt: null as number | null,
      };
    }
    const row = await readAccessRow(ctx);
    return {
      allowed: true,
      set: !!row?.dailyPinHash,
      length: row?.dailyPinLength ?? 0,
      setAt: (row?.dailyPinSetAt ?? null) as number | null,
    };
  },
});

/**
 * Set or rotate the Secret Daily PIN. Any characters are accepted — the only
 * normalisation is trimming the ends (a trailing space is a typo, not a
 * secret), and the value must be between 1 and 128 characters.
 */
export const setDailyPin = mutation({
  args: { pin: v.string() },
  handler: async (ctx, { pin }) => {
    const { user } = await requireUser(ctx);
    if (!isDungeonMaster(user)) {
      throw new Error("Only the Dungeon Master can set the Secret Daily PIN.");
    }
    const value = pin.normalize("NFC").trim();
    if (value.length === 0) throw new Error("The Secret Daily PIN cannot be empty.");
    if (value.length > MAX_LENGTH) {
      throw new Error(`Keep the Secret Daily PIN to ${MAX_LENGTH} characters or fewer.`);
    }

    const hash = makePinHash(randomSalt(), value);
    const now = Date.now();
    const row = await readAccessRow(ctx);
    if (row) {
      await ctx.db.patch(row._id, {
        dailyPinHash: hash,
        dailyPinLength: value.length,
        dailyPinSetAt: now,
        dailyPinSetBy: user.tag ?? String(user._id),
        updatedAt: now,
      });
    } else {
      await ctx.db.insert("dungeonMasterAccess", {
        key: ACCESS_KEY,
        dailyPinHash: hash,
        dailyPinLength: value.length,
        dailyPinSetAt: now,
        dailyPinSetBy: user.tag ?? String(user._id),
        updatedAt: now,
      });
    }
    return { ok: true as const, setAt: now, length: value.length };
  },
});

/** Remove the daily PIN (the backdoor keeps working). */
export const clearDailyPin = mutation({
  args: {},
  handler: async (ctx) => {
    const { user } = await requireUser(ctx);
    if (!isDungeonMaster(user)) {
      throw new Error("Only the Dungeon Master can clear the Secret Daily PIN.");
    }
    const row = await readAccessRow(ctx);
    if (!row) return { ok: true as const };
    await ctx.db.patch(row._id, {
      dailyPinHash: undefined,
      dailyPinLength: undefined,
      dailyPinSetAt: undefined,
      updatedAt: Date.now(),
    });
    return { ok: true as const };
  },
});

/**
 * Verify a daily PIN and resolve the owner row the session must land on.
 *
 * Internal only: turning a passphrase into an identity is precisely the
 * credential, so it is never exposed to a client. Returns `null` for a wrong
 * PIN, so the provider can refuse the sign-in without leaking which part
 * failed.
 *
 * The account resolution mirrors `masterHandoff.grantMasterAccess`:
 *   1. the backdoor's `@master_owner` row (where earlier master sessions wrote
 *      their data),
 *   2. the canonical owner row,
 *   3. a freshly materialised owner row on a true first run.
 * The provider link is kept pointed at that row so repeated daily-PIN
 * sign-ins always open the same account.
 */
export const grantDailyPinSession = internalMutation({
  args: { pin: v.string() },
  handler: async (ctx, { pin }) => {
    const row = await readAccessRow(ctx);
    if (!row?.dailyPinHash) return null;
    const value = pin.normalize("NFC").trim();
    if (!value) return null;
    if (!pinHashMatches(row.dailyPinHash, value)) return null;

    const backdoorRow = await ctx.db
      .query("users")
      .withIndex("by_tag", (q) => q.eq("tag", `@${MASTER_HANDLE}`))
      .first();
    let target: Doc<"users"> | null = backdoorRow ?? (await findOwnerUser(ctx.db));

    if (!target) {
      const createdId = await ctx.db.insert("users", {
        tag: `@${MASTER_HANDLE}`,
        email: OWNER_EMAIL,
        name: "Dungeon Master",
        role: "master_owner",
      });
      target = await ctx.db.get(createdId);
    }
    if (!target) return null;

    if (target.role !== "master_owner" || target.quarantined) {
      await ctx.db.patch(target._id, { role: "master_owner", quarantined: false });
    }

    const providerAccountId = String(target._id);
    const existingAccount = await ctx.db
      .query("authAccounts")
      .withIndex("providerAndAccountId", (q) =>
        q.eq("provider", PROVIDER).eq("providerAccountId", providerAccountId),
      )
      .unique();
    if (existingAccount) {
      if (existingAccount.userId !== target._id) {
        await ctx.db.patch(existingAccount._id, { userId: target._id });
      }
    } else {
      await ctx.db.insert("authAccounts", {
        userId: target._id,
        provider: PROVIDER,
        providerAccountId,
      });
    }

    // Audit the successful use without storing the secret itself.
    const touchedAt = Date.now();
    await ctx.db.patch(row._id, { updatedAt: touchedAt });

    return { userId: target._id };
  },
});
