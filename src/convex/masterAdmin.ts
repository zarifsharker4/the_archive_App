import { v } from "convex/values";
import type { Doc } from "./_generated/dataModel";
import {
  mutation,
  query,
  type MutationCtx,
  type QueryCtx,
} from "./_generated/server";
import { randomToken } from "./referrals";
import { isOwnerTag, makePinHash, normalizeTag, requireUser } from "./util";

/**
 * Master Controls — member administration.
 *
 * Everything in this module is reserved for the Dungeon Master (@Zarif_Sarker).
 * It backs the three destructive-but-reversible powers that used to live
 * nowhere in the UI:
 *
 *   • removing a member's @tag (the account survives, the handle is released);
 *   • restricting / banning a member (the existing quarantine mechanism, which
 *     signs the account out and hides it everywhere without destroying data);
 *   • promoting / demoting a Co-Owner (`isSecondaryOwner` + secondary role).
 *
 * Every handler re-checks the owner tag server-side, so hiding the panel from
 * other accounts is presentation only — never the security boundary.
 */

async function requireMaster(ctx: QueryCtx | MutationCtx) {
  const { userId, user } = await requireUser(ctx);
  if (!isOwnerTag(user.tag)) {
    throw new Error("Dungeon Master privileges required");
  }
  return { userId, user };
}

/**
 * Resolve a member by @tag. A bounded scan is deliberate: admin actions target
 * one account at a time, and the scan also finds rows whose tag casing drifted
 * from the canonical spelling.
 */
async function findMember(
  ctx: QueryCtx | MutationCtx,
  tag: string,
): Promise<Doc<"users">> {
  const needle = normalizeTag(tag).toLowerCase();
  if (!needle) throw new Error("Enter a @tag");
  const rows = await ctx.db.query("users").take(1000);
  const target =
    rows.find((row) => (row.tag ?? "").toLowerCase() === needle) ?? null;
  if (!target) throw new Error(`No account found with ${needle}`);
  return target;
}

/** Master-only roster used by the moderation panel. */
export const listMembers = query({
  args: {},
  handler: async (ctx) => {
    const { userId } = await requireMaster(ctx);
    // Every account is listed — ordinary, guest and master rows alike.
    const rows = await ctx.db.query("users").take(2000);
    return rows
      .map((row) => ({
        _id: row._id,
        tag: row.tag ?? null,
        email: row.email ?? null,
        name: row.name ?? null,
        role: row.role ?? null,
        isCoOwner: !!row.isSecondaryOwner || row.role === "secondary_owner",
        quarantined: !!row.quarantined,
        quarantineReason: row.quarantineReason ?? null,
        proUnlocked: !!row.proUnlocked && !row.premiumRevokedAt,
        isGuest: !!row.isAnonymous,
        isTempMaster: row.isTempMaster === true,
        isMe: row._id === userId,
        isOwner: isOwnerTag(row.tag),
      }))
      .sort((a, b) =>
        (a.tag ?? a.email ?? "").localeCompare(b.tag ?? b.email ?? ""),
      );
  },
});

/**
 * Master-only: release a member's @tag.
 *
 * The account, its records and its credentials are untouched — the handle is
 * simply cleared (and any Co-Owner role demoted to a plain member) so the tag
 * can be reclaimed. The Dungeon Master's own row can never be stripped.
 */
export const removeMemberTag = mutation({
  args: { tag: v.string() },
  handler: async (ctx, { tag }) => {
    await requireMaster(ctx);
    const target = await findMember(ctx, tag);
    if (isOwnerTag(target.tag)) {
      throw new Error("Refusing to strip the Dungeon Master's @tag");
    }
    const removed = target.tag ?? null;
    await ctx.db.patch(target._id, {
      tag: undefined,
      role: "user",
      isSecondaryOwner: undefined,
      ownerAccessPinHash: undefined,
    });
    return { removed };
  },
});

/**
 * Master-only: restrict, ban or clear a member.
 *
 * Both `restrict` and `ban` use the existing quarantine path — the account is
 * signed out and invisible in every directory, DM list and feed, and nothing is
 * destroyed. A ban also revokes Lifetime Premium, so unbanning does not silently
 * hand the tier back. `clear` returns the account to normal service.
 */
export const setMemberAccess = mutation({
  args: {
    tag: v.string(),
    action: v.union(
      v.literal("restrict"),
      v.literal("ban"),
      v.literal("clear"),
    ),
    reason: v.optional(v.string()),
  },
  handler: async (ctx, { tag, action, reason }) => {
    const { userId: masterId } = await requireMaster(ctx);
    const target = await findMember(ctx, tag);
    if (isOwnerTag(target.tag)) {
      throw new Error("The Dungeon Master account cannot be restricted");
    }

    if (action === "clear") {
      await ctx.db.patch(target._id, {
        quarantined: undefined,
        quarantinedAt: undefined,
        quarantinedBy: undefined,
        quarantineReason: undefined,
      });
      return { tag: target.tag ?? null, action };
    }

    const label =
      action === "ban" ? "Banned by the Dungeon Master" : "Restricted by the Dungeon Master";
    const cleanReason = (reason ?? "").trim().slice(0, 160);
    await ctx.db.patch(target._id, {
      quarantined: true,
      quarantinedAt: Date.now(),
      quarantinedBy: masterId,
      quarantineReason: cleanReason || label,
      ...(action === "ban"
        ? { proUnlocked: false, premiumRevokedAt: Date.now() }
        : {}),
    });
    return { tag: target.tag ?? null, action };
  },
});

/**
 * Master-only: promote a member to Co-Owner, or demote one again.
 *
 * Promotion mirrors `vault.createSecondaryOwner` (the Co-Owner Access PIN is
 * the fixed 1395) but is a single click from the moderation panel instead of a
 * PIN-entry form. The Master's session is already the authorization here.
 */
export const setCoOwner = mutation({
  args: { tag: v.string(), promote: v.boolean() },
  handler: async (ctx, { tag, promote }) => {
    await requireMaster(ctx);
    const target = await findMember(ctx, tag);
    if (isOwnerTag(target.tag)) {
      throw new Error("The Dungeon Master is already the highest tier");
    }

    if (promote) {
      const salt = randomToken().slice(0, 8);
      await ctx.db.patch(target._id, {
        isSecondaryOwner: true,
        role: "secondary_owner",
        ownerAccessPinHash: makePinHash(salt, "1395"),
      });
      return { tag: target.tag ?? null, promote: true, accessPin: "1395" };
    }

    await ctx.db.patch(target._id, {
      isSecondaryOwner: undefined,
      role: "member",
      ownerAccessPinHash: undefined,
    });
    return { tag: target.tag ?? null, promote: false, accessPin: null };
  },
});
