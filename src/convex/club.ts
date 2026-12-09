import { v } from "convex/values";
import {
  mutation,
  query,
  type MutationCtx,
  type QueryCtx,
} from "./_generated/server";
import type { Doc, Id } from "./_generated/dataModel";
import { isOwnerTag, requireUser, resolveUserByTag } from "./util";

/**
 * HAWKINS CLUB — strictly invite-only.
 *
 * Access is one of three states, and nothing else:
 *   • Master Owner: always in, can invite and remove members.
 *   • Member: accepted an invitation. Sees the club and its Hellfire chat.
 *   • Everyone else: no club, no Hellfire, no member list, no group row.
 *
 * The club's own group chat is one `dmGroups` row with `clubKey` set. Its
 * membership is kept equal to the member list, so the existing Cerebro group
 * chat — and its membership check on every message — is the only way in.
 */

const CLUB_KEY = "hawkins-club";
const CLUB_NAME = "Hellfire";
const MAX_MEMBERS = 40;

async function clubGroup(
  ctx: QueryCtx | MutationCtx,
): Promise<Doc<"dmGroups"> | null> {
  return await ctx.db
    .query("dmGroups")
    .withIndex("by_club", (q) => q.eq("clubKey", CLUB_KEY))
    .first();
}

async function memberRow(
  ctx: QueryCtx | MutationCtx,
  userId: Id<"users">,
): Promise<Doc<"clubMembers"> | null> {
  return await ctx.db
    .query("clubMembers")
    .withIndex("by_user", (q) => q.eq("userId", userId))
    .first();
}

async function pendingInvite(
  ctx: QueryCtx | MutationCtx,
  userId: Id<"users">,
): Promise<Doc<"clubInvites"> | null> {
  return await ctx.db
    .query("clubInvites")
    .withIndex("by_to_status", (q) => q.eq("toId", userId).eq("status", "pending"))
    .first();
}

async function requireMaster(ctx: MutationCtx | QueryCtx) {
  const { userId, user } = await requireUser(ctx);
  if (!isOwnerTag(user.tag)) {
    throw new Error("Only the Master Owner manages Hawkins Club.");
  }
  return { userId, user };
}

/** Add one account to the club's Hellfire group, if the group exists. */
async function joinGroup(
  ctx: MutationCtx,
  userId: Id<"users">,
): Promise<void> {
  const group = await clubGroup(ctx);
  if (!group) return;
  if (group.memberIds.includes(userId)) return;
  await ctx.db.patch(group._id, {
    memberIds: [...group.memberIds, userId],
    lastAt: Date.now(),
  });
}

/** Remove one account from the club's Hellfire group. */
async function leaveGroup(
  ctx: MutationCtx,
  userId: Id<"users">,
): Promise<void> {
  const group = await clubGroup(ctx);
  if (!group) return;
  if (!group.memberIds.includes(userId)) return;
  await ctx.db.patch(group._id, {
    memberIds: group.memberIds.filter((id) => id !== userId),
    lastAt: Date.now(),
  });
}

/** The caller's whole club picture. Safe for anyone: denies by omission. */
export const myStatus = query({
  args: {},
  handler: async (ctx) => {
    const { userId, user } = await requireUser(ctx);
    const master = isOwnerTag(user.tag);
    const member = master || !!(await memberRow(ctx, userId));
    if (!member) {
      const invite = await pendingInvite(ctx, userId);
      return {
        master: false,
        member: false,
        invite: invite
          ? { id: invite._id, fromTag: invite.fromTag, createdAt: invite.createdAt }
          : null,
        members: 0,
        groupName: CLUB_NAME as string | null,
      };
    }
    const group = await clubGroup(ctx);
    const rows = await ctx.db.query("clubMembers").collect();
    return {
      master,
      member: true,
      invite: null,
      members: rows.length + 1, // the Master Owner is always in
      groupName: group?.name ?? (CLUB_NAME as string | null),
    };
  },
});

/** The pending invitation for the caller, shown in Notifications. */
export const myInvite = query({
  args: {},
  handler: async (ctx) => {
    const { userId } = await requireUser(ctx);
    const invite = await pendingInvite(ctx, userId);
    if (!invite) return null;
    return {
      id: invite._id,
      fromTag: invite.fromTag,
      createdAt: invite.createdAt,
    };
  },
});

/** Create (once) the club's Hellfire group. Master Owner only. */
export const ensureHellfire = mutation({
  args: {},
  handler: async (ctx) => {
    const { userId, user } = await requireMaster(ctx);
    const existing = await clubGroup(ctx);
    if (existing) return { groupId: existing._id, created: false };
    const members = await ctx.db.query("clubMembers").collect();
    const memberIds = Array.from(
      new Set<Id<"users">>([userId as Id<"users">, ...members.map((m) => m.userId)]),
    );
    const groupId = await ctx.db.insert("dmGroups", {
      name: CLUB_NAME,
      ownerId: userId as Id<"users">,
      ownerTag: user.tag ?? "master",
      memberIds,
      adminIds: [],
      lastAt: Date.now(),
      clubKey: CLUB_KEY,
    });
    return { groupId, created: true };
  },
});

/** Invite a @tag. Master Owner only. */
export const invite = mutation({
  args: { tag: v.string() },
  handler: async (ctx, { tag }) => {
    const { userId, user } = await requireMaster(ctx);
    const target = await resolveUserByTag(ctx.db, tag);
    if (!target) throw new Error("No account holds that @tag.");
    if (target._id === userId) throw new Error("The Master Owner is already in the club.");
    if (isOwnerTag(target.tag)) {
      throw new Error("That account is already the Master Owner.");
    }
    if (await memberRow(ctx, target._id)) {
      throw new Error("That account is already a member.");
    }
    const existing = await pendingInvite(ctx, target._id);
    if (existing) {
      return { inviteId: existing._id, alreadySent: true };
    }
    const rows = await ctx.db.query("clubMembers").collect();
    if (rows.length + 1 >= MAX_MEMBERS) {
      throw new Error(`Hawkins Club holds at most ${MAX_MEMBERS} accounts.`);
    }
    const inviteId = await ctx.db.insert("clubInvites", {
      toId: target._id,
      toTag: target.tag ?? tag,
      fromId: userId as Id<"users">,
      fromTag: user.tag ?? "master",
      status: "pending",
      createdAt: Date.now(),
    });
    return { inviteId, alreadySent: false };
  },
});

/** Accept the caller's own invitation and join the club's Hellfire. */
export const accept = mutation({
  args: { inviteId: v.optional(v.id("clubInvites")) },
  handler: async (ctx, { inviteId }) => {
    const { userId, user } = await requireUser(ctx);
    const invite = inviteId
      ? await ctx.db.get(inviteId)
      : await pendingInvite(ctx, userId);
    if (!invite) throw new Error("There is no Hawkins Club invitation here.");
    if (invite.toId !== userId) throw new Error("That invitation is not yours.");
    if (invite.status !== "pending") {
      throw new Error("That invitation is no longer open.");
    }
    if (!user.tag) throw new Error("Claim your @tag before joining the club.");
    if (!(await memberRow(ctx, userId))) {
      await ctx.db.insert("clubMembers", {
        userId,
        tag: user.tag,
        joinedAt: Date.now(),
        invitedByTag: invite.fromTag,
      });
    }
    await ctx.db.patch(invite._id, { status: "accepted", answeredAt: Date.now() });
    await joinGroup(ctx, userId);
    return { ok: true as const };
  },
});

/** Decline the caller's own invitation. */
export const decline = mutation({
  args: { inviteId: v.optional(v.id("clubInvites")) },
  handler: async (ctx, { inviteId }) => {
    const { userId } = await requireUser(ctx);
    const invite = inviteId
      ? await ctx.db.get(inviteId)
      : await pendingInvite(ctx, userId);
    if (!invite) return { ok: true as const };
    if (invite.toId !== userId) throw new Error("That invitation is not yours.");
    await ctx.db.patch(invite._id, { status: "declined", answeredAt: Date.now() });
    return { ok: true as const };
  },
});

/** Members of the club. Master Owner and members only. */
export const members = query({
  args: {},
  handler: async (ctx) => {
    const { userId, user } = await requireUser(ctx);
    const master = isOwnerTag(user.tag);
    if (!master && !(await memberRow(ctx, userId))) return [];
    const rows = await ctx.db.query("clubMembers").collect();
    return rows
      .map((row) => ({
        userId: row.userId,
        tag: row.tag,
        joinedAt: row.joinedAt,
        invitedByTag: row.invitedByTag ?? null,
        master: false,
      }))
      .sort((a, b) => a.joinedAt - b.joinedAt);
  },
});

/** Open invitations. Master Owner only. */
export const invites = query({
  args: {},
  handler: async (ctx) => {
    await requireMaster(ctx);
    const rows = await ctx.db
      .query("clubInvites")
      .withIndex("by_status_time", (q) => q.eq("status", "pending"))
      .order("desc")
      .take(50);
    return rows.map((row) => ({
      id: row._id,
      toTag: row.toTag,
      createdAt: row.createdAt,
    }));
  },
});

/** Remove a member. Master Owner only; the Master cannot remove itself. */
export const removeMember = mutation({
  args: { userId: v.id("users") },
  handler: async (ctx, { userId: targetId }) => {
    const me = await requireMaster(ctx);
    if (targetId === me.userId) throw new Error("The Master Owner cannot be removed.");
    const row = await memberRow(ctx, targetId);
    if (!row) return { removed: false };
    await ctx.db.delete(row._id);
    await leaveGroup(ctx, targetId);
    return { removed: true };
  },
});
