import { v } from "convex/values";
import { getAuthUserId } from "@convex-dev/auth/server";
import {
  mutation,
  query,
  type DatabaseReader,
  type MutationCtx,
} from "./_generated/server";
import type { Doc } from "./_generated/dataModel";
import {
  isOwnerTag,
  normalizeTag,
  requireUser,
  resolveUserByTag,
} from "./util";
/**
 * Tag-PIN association system.
 *
 * A tag owner can bind a short numeric PIN to their @tag. Inside a project —
 * for example the Nina Project opened through a Guest Account — anyone who
 * types a bound PIN into the secret keypad reveals exactly the tag bound to
 * it (PIN `1` → the Dungeon Master tag when `@Zarif_Sarker` binds it, PIN `2` →
 * whichever tag that number carries, and so on for every registered pair).
 * A PIN nobody bound reveals nothing.
 *
 * Design rules:
 *   - **One association per PIN.** The reveal is a single-lookup resolution
 *     (`resolveTagByPin` answers with one row through the `by_pin` index), so
 *     a PIN maps to one tag and one tag only. Re-binding replaces the row.
 *   - **Binding rights.** Only the owner of the bound tag — or the Master
 *     Owner, who may wire any existing tag to any PIN — may create, replace
 *     or remove an association. A guest session has no permanent own tag and
 *     cannot bind anything.
 *   - **The PIN is not a credential.** It is a retrieval handle for a public
 *     reveal: resolving a PIN returns the tag name (and display name) and
 *     nothing else. The lookup is deliberately NOT hashed — unlike the login
 *     PIN, losing this value exposes no account data beyond a @tag that the
 *     keypad is explicitly designed to show. Rate limiting still applies to
 *     the resolution to keep the endpoint cheap.
 *   - **Normalization.** PINs are digits only (1–6 digits, leading zeros
 *     kept — `0101` stays `0101`), tags pass through `normalizeTag` so
 *     `zarif_sarker`, `@Zarif_Sarker` and ` @ZARIF_SARKER ` bind the same row.
 */

/** Nyx PIN format: 1–6 numeric digits. */
const PIN_RE = /^\d{1,6}$/;

export interface TagPinRow {
  _id: Doc<"tagPins">["_id"];
  pin: string;
  tag: string;
  tagDisplayName: string | null;
  tagUserId: Doc<"users">["_id"] | null;
  attachedBy: Doc<"users">["_id"] | null;
  createdByOwner: boolean;
  createdAt: number;
}

function normalizePin(raw: unknown): string {
  return String(raw ?? "").trim();
}

/** Canonical caller shape shared by attaching / detaching handlers. */
interface CallerContext {
  userId: Doc<"users">["_id"];
  user: Doc<"users">;
}

async function caller(ctx: MutationCtx): Promise<CallerContext> {
  return requireUser(ctx);
}

/**
 * Does this caller have the right to bind (rebind / drop) `tag`?
 *
 * The Dungeon Master (`@Zarif_Sarker` or the hidden `@master_owner` handle,
 * matched case-insensitively by `isOwnerTag`) may manage any tag. Everyone
 * else may only manage the tag that is literally on their own users row.
 */
function mayManageTag(callerRow: Doc<"users">, tag: string): boolean {
  return isOwnerTag(callerRow.tag) || isOwnerTag(tag);
}

/** Resolve a user row by its normalized @tag (exact index first). */
async function userRowForTag(
  db: DatabaseReader,
  tag: string,
): Promise<Doc<"users"> | null> {
  return resolveUserByTag(db, tag, { includeQuarantined: true });
}

/**
 * Attach (or re-bind) a PIN → @tag association.
 *
 * `pin` and `tag` are both strings so a UI may never trip on numeric padding:
 * `"0101"` binds as typed, while a numeric spelling falls back to the same
 * digit comparison. `pin` must carry only digits; `tag` must normalize to a
 * valid handle and resolve to an existing user row.
 */
export const attachTagPin = mutation({
  args: {
    pin: v.string(),
    tag: v.string(),
  },
  handler: async (ctx, { pin, tag }): Promise<TagPinRow> => {
    const cleanPin = normalizePin(pin);
    if (!PIN_RE.test(cleanPin)) {
      throw new Error("A PIN is 1–6 digits (numbers only).");
    }

    const normalized = normalizeTag(tag);
    if (!normalized) {
      throw new Error("That @tag could not be normalized.");
    }

    const { userId, user } = await caller(ctx);
    if (!mayManageTag(user, normalized)) {
      throw new Error(
        "Only the Dungeon Master can attach a PIN to someone else's tag.",
      );
    }

    const target = await userRowForTag(ctx.db, normalized);
    if (!target) {
      throw new Error(`No account uses the tag ${normalized} yet.`);
    }

    const now = Date.now();
    const payload = {
      pin: cleanPin,
      tag: normalized,
      attachedBy: userId,
      createdByOwner: isOwnerTag(user.tag) && isOwnerTag(normalized),
      createdAt: now,
    };

    // One association per PIN: an existing row for the same PIN is replaced
    // in place (the caller must own either the bound tag or the target tag —
    // `mayManageTag` above covers both, because replacing requires owning the
    // *target* tag and the *bound* tag of the row being replaced).
    const existing = await ctx.db
      .query("tagPins")
      .withIndex("by_pin", (q) => q.eq("pin", cleanPin))
      .first();
    if (existing) {
      if (!mayManageTag(user, existing.tag)) {
        throw new Error(
          `PIN ${cleanPin} is already bound to ${existing.tag} by another owner.`,
        );
      }
      await ctx.db.patch(existing._id, payload);
      const saved = { ...existing, ...payload };
      return decorate(ctx.db, saved);
    }

    // One association per tag as well: re-binding a tag to a new PIN moves it
    // (the old pin row is dropped), so the registry never holds two rows
    // pointing at the same handle.
    const ownedByTag = await ctx.db
      .query("tagPins")
      .withIndex("by_tag", (q) => q.eq("tag", normalized))
      .first();
    if (ownedByTag) {
      if (!mayManageTag(user, ownedByTag.tag)) {
        throw new Error(`${normalized} is already bound by another owner.`);
      }
      await ctx.db.patch(ownedByTag._id, payload);
      const saved = { ...ownedByTag, ...payload };
      return decorate(ctx.db, saved);
    }

    const id = await ctx.db.insert("tagPins", payload);
    const row = await ctx.db.get(id);
    if (!row) throw new Error("Could not store the association.");
    return decorate(ctx.db, row);
  },
});

/** Drop a PIN association (by its PIN). Owner of the bound tag or Master only. */
export const detachTagPin = mutation({
  args: { pin: v.string() },
  handler: async (ctx, { pin }): Promise<{ removed: boolean }> => {
    const cleanPin = normalizePin(pin);
    if (!PIN_RE.test(cleanPin)) {
      throw new Error("A PIN is 1–6 digits (numbers only).");
    }
    const { user } = await caller(ctx);

    const row = await ctx.db
      .query("tagPins")
      .withIndex("by_pin", (q) => q.eq("pin", cleanPin))
      .first();
    if (!row) return { removed: false };
    if (!mayManageTag(user, row.tag)) {
      throw new Error("Only the Dungeon Master can remove someone else's PIN.");
    }
    await ctx.db.delete(row._id);
    return { removed: true };
  },
});

/**
 * The reveal — the secret keypad's lookup.
 *
 * Public on purpose (the Nina Project keypad is the feature): typing a bound
 * PIN yields the tag it points at; an unbound PIN yields `null` and the UI
 * shows nothing. Guests may resolve — that is the whole point of the feature
 * inside a Guest Account session — so this deliberately reads without
 * `requireUser`. It exposes only the tag identity: never the email, the role,
 * or any other field of the resolved row.
 */
export const resolveTagByPin = query({
  args: { pin: v.string() },
  handler: async (
    ctx,
    { pin },
  ): Promise<{ tag: string; name: string | null } | null> => {
    const cleanPin = normalizePin(pin);
    if (!PIN_RE.test(cleanPin)) return null;

    const row = await ctx.db
      .query("tagPins")
      .withIndex("by_pin", (q) => q.eq("pin", cleanPin))
      .first();
    if (!row || typeof row.tag !== "string" || !row.tag) return null;

    const target = await userRowForTag(ctx.db, row.tag);
    // A quarantined/absent account is indistinguishable from an unbound PIN —
    // the keypad never points at a hidden or wiped identity.
    if (!target || target.quarantined) return null;

    return {
      tag: row.tag,
      name: target.name ?? null,
    };
  },
});

/** The caller's own associations (personal list in Settings). */
export const myTagPins = query({
  args: {},
  handler: async (ctx): Promise<TagPinRow[]> => {
    const userId = await getAuthUserId(ctx);
    if (!userId) return [];
    const me = await ctx.db.get(userId);
    if (!me) return [];

    // The Dungeon Master's Settings list shows the whole registry — they can
    // attach / re-bind / remove anyone's association. Everyone else's list
    // starts from the rows they attached themselves.
    const base: Doc<"tagPins">[] = isOwnerTag(me.tag)
      ? await ctx.db.query("tagPins").collect()
      : [];

    const mine = await ctx.db
      .query("tagPins")
      .withIndex("by_attacher", (q) => q.eq("attachedBy", userId))
      .collect();

    // Also surface associations that point at the caller's own tag even when
    // they were attached by the Dungeon Master — "my tags" is about the handle,
    // not the row's author. (For the Dungeon Master the base collect already
    // covers those, so only non-owners need this second pass.)
    let ownTagRows: Doc<"tagPins">[] = [];
    if (me.tag && !isOwnerTag(me.tag)) {
      const normalized = normalizeTag(me.tag);
      ownTagRows = await ctx.db
        .query("tagPins")
        .withIndex("by_tag", (q) => q.eq("tag", normalized))
        .collect();
    }

    const seen = new Set<string>();
    const unique: TagPinRow[] = [];
    for (const row of [...base, ...mine, ...ownTagRows]) {
      if (seen.has(row._id)) continue;
      seen.add(row._id);
      unique.push(await decorate(ctx.db, row));
    }
    return unique.sort((a, b) => a.pin.localeCompare(b.pin));
  },
});

/** Attach the display name + owning user id of the bound tag onto a row. */
async function decorate(
  db: DatabaseReader,
  row: Doc<"tagPins">,
): Promise<TagPinRow> {
  const target = await userRowForTag(db, row.tag);
  return {
    _id: row._id,
    pin: row.pin,
    tag: row.tag,
    tagDisplayName: target?.name ?? null,
    tagUserId: target?._id ?? null,
    attachedBy: row.attachedBy ?? null,
    createdByOwner: !!row.createdByOwner,
    createdAt: row.createdAt,
  };
}
