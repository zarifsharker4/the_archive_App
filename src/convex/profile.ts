import { v } from "convex/values";
import { Doc } from "./_generated/dataModel";
import { MutationCtx, mutation, query } from "./_generated/server";
import {
  GUEST_TAG_PREFIX,
  NOT_QUARANTINED,
  TAG_RE,
  findUserByTagIndexed,
  isGuestUser,
  isQuarantined,
  isStaleReservation,
  normalizeTag,
  requireUser,
  resolveUserByTag,
} from "./util";

const BIO_MAX = 280;

/** Key of the monotonic guest-tag sequence in the `counters` table. */
const GUEST_TAG_COUNTER = "guestTagSeq";

/** Next value of the guest-tag sequence (`Guest 1`, `Guest 2`, ...). */
async function nextGuestNumber(ctx: MutationCtx): Promise<number> {
  const row = await ctx.db
    .query("counters")
    .withIndex("by_name", (q) => q.eq("name", GUEST_TAG_COUNTER))
    .first();
  const value = (row?.value ?? 0) + 1;
  if (row) await ctx.db.patch(row._id, { value });
  else await ctx.db.insert("counters", { name: GUEST_TAG_COUNTER, value });
  return value;
}

/**
 * Grant the current (anonymous) session its server-assigned `@guest_N` handle.
 *
 * Guest mode is the throwaway demo path, so the visitor never types or chooses
 * anything: the server hands out the next number in the sequence (`Guest 1`,
 * `Guest 2`, ...) the instant they enter. Idempotent — a session that already
 * holds a guest handle keeps exactly that handle, so a retried call can never
 * burn a second number or rename the account.
 */
export const claimGuestTag = mutation({
  args: {},
  handler: async (ctx) => {
    const { userId, user } = await requireUser(ctx);
    const existing = (user.tag ?? "").toLowerCase();
    if (existing.startsWith(GUEST_TAG_PREFIX)) {
      return { tag: user.tag ?? existing, name: user.name ?? null, created: false };
    }
    if (user.tag) {
      // A registered account must never be silently re-labelled as a guest.
      throw new Error("This account already has a permanent @tag.");
    }

    for (let attempt = 0; attempt < 25; attempt++) {
      const n = await nextGuestNumber(ctx);
      const candidate = `${GUEST_TAG_PREFIX}${n}`;
      const hit = await resolveUserByTag(ctx.db, candidate, { includeQuarantined: true });
      if (hit && !isQuarantined(hit)) continue;
      if (hit) {
        // Reuse any quarantined guest row instead of burning a fresh number.
        const guestName = `Guest ${n}`;
        await ctx.db.patch(userId, { tag: candidate, name: guestName });
        return { tag: candidate, name: guestName, created: false };
      }
      const name = `Guest ${n}`;
      await ctx.db.patch(userId, { tag: candidate, name });
      return { tag: candidate, name, created: true };
    }

    throw new Error("Could not allocate a guest tag — please try again");
  },
});

/**
 * Instant @tag availability check for the registration gate.
 *
 * A plain `query` (not a mutation) resolved entirely through the `by_tag`
 * index, so the "is this handle free?" answer the sign-up screen needs is a
 * cheap reactive read the client can debounce instead of a transaction.
 */
export const tagAvailable = query({
  args: { tag: v.string() },
  handler: async (ctx, { tag }) => {
    const normalized = normalizeTag(tag).toLowerCase();
    if (!normalized || !TAG_RE.test(normalized)) {
      return { valid: false, available: false, reason: "invalid" as const };
    }
    if (normalized.startsWith(GUEST_TAG_PREFIX)) {
      return { valid: true, available: false, reason: "reserved" as const };
    }
    // Index-only: the answer must arrive instantly on every keystroke.
    const found = await findUserByTagIndexed(ctx.db, normalized);
    if (isStaleReservation(found)) {
      return { valid: true, available: true, reason: "expired" as const };
    }
    if (isQuarantined(found)) {
      return { valid: true, available: true, reason: "quarantined" as const };
    }
    return {
      valid: true,
      available: !found,
      reason: found ? ("taken" as const) : ("free" as const),
    };
  },
});

export const updateProfile = mutation({
  args: { tag: v.optional(v.string()), bio: v.optional(v.string()) },
  handler: async (ctx, { tag, bio }) => {
    const { userId, user } = await requireUser(ctx);

    if (tag !== undefined) {
      // Guest handles are allocated by the server and are strictly read-only:
      // they must not be typed, customized or renamed by the visitor.
      if (isGuestUser(user)) {
        throw new Error(
          "Guest handles are assigned automatically and cannot be changed. Register a full account to choose your own @tag.",
        );
      }

      const normalized = normalizeTag(tag).toLowerCase();
      if (normalized !== user.tag) {
        if (!TAG_RE.test(normalized)) {
          throw new Error(
            "Tags start with @ and use letters or digits (no spaces)",
          );
        }
        if (normalized.startsWith(GUEST_TAG_PREFIX)) {
          throw new Error("That handle style is reserved for guest accounts.");
        }
        const existing = await resolveUserByTag(ctx.db, normalized);
        if (
          existing &&
          existing._id !== userId &&
          !isStaleReservation(existing) &&
          !isQuarantined(existing)
        ) {
          throw new Error("That tag is already taken");
        }
      }
    }

    const patch: { tag?: string; bio?: string } = {};
    // Always stored lowercase, so the `by_tag` index resolves any casing a
    // visitor types without falling back to a scan.
    if (tag !== undefined) patch.tag = normalizeTag(tag).toLowerCase();
    if (bio !== undefined) {
      patch.bio = bio.trim().slice(0, BIO_MAX);
    }
    if (Object.keys(patch).length > 0) {
      await ctx.db.patch(userId, patch);
    }
    return await ctx.db.get(userId) as Doc<"users">;
  },
});

export const getByTag = query({
  args: { tag: v.string() },
  handler: async (ctx, { tag }) => {
    const found = await resolveUserByTag(ctx.db, tag);
    return found && !isQuarantined(found) ? found : null;
  },
});

export const getMe = query({
  args: {},
  handler: async (ctx) => {
    const { user } = await requireUser(ctx);
    return user;
  },
});

// Directory for starting DMs. Excludes users involved in a block with the caller.
export const listDirectory = query({
  args: {},
  handler: async (ctx) => {
    const { userId } = await requireUser(ctx);
    const users = await ctx.db
      .query("users")
      .filter((q) => q.neq(q.field("tag"), undefined))
      .filter(NOT_QUARANTINED)
      .take(200);

    const [blockedByMe, blockingMe] = await Promise.all([
      ctx.db
        .query("blocks")
        .withIndex("by_blocker", (q) => q.eq("blockerId", userId))
        .collect(),
      ctx.db
        .query("blocks")
        .withIndex("by_blocked", (q) => q.eq("blockedId", userId))
        .collect(),
    ]);
    const excluded = new Set([
      ...blockedByMe.map((b) => b.blockedId),
      ...blockingMe.map((b) => b.blockerId),
    ]);

    return users
      .filter((u) => u._id !== userId && !excluded.has(u._id))
      .map((u) => ({
        _id: u._id,
        tag: u.tag!,
        name: u.name,
        image: u.image,
      }));
  },
});
