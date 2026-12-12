import { getAuthUserId } from "@convex-dev/auth/server";
import { internalMutation, query } from "./_generated/server";
import { mutation } from "./_generated/server";
import {
  isQuarantined,
  isStaleReservation,
  maskEmail,
  resolveUserByTag,
} from "./util";
import { v } from "convex/values";

/**
 * Get the current signed in user. Returns null if the user is not signed in.
 * THIS FUNCTION IS READ-ONLY. DO NOT MODIFY.
 *
 * Quarantined accounts are reported as `null` on purpose. That is the signal
 * the client watches for: a session that was valid a moment ago now resolves
 * to "signed out", which is exactly what a wiped account must see. It forces
 * the client to drop its cached state and fall back to the welcome screen
 * (see `src/lib/purge.ts` + `WipedGuard`).
 */
export const currentUser = query({
  args: {},
  handler: async (ctx) => {
    const userId = await getAuthUserId(ctx);
    if (userId === null) return null;
    const user = await ctx.db.get(userId);
    if (!user) return null;
    if (isQuarantined(user)) return null;

    // Credential material never crosses this boundary for a non-owner.
    //
    // `currentUser` feeds every client component (`useAuth().user`), so the
    // Dungeon Master's saved provider keys used to be serialised into *that
    // account's own* session — fine for him, but it also meant the shape of the
    // row (and any key a future write put on a member) was one careless render
    // away from a leak. Only the Dungeon Master's own session keeps the fields;
    // everyone else — including Co-Owners — receives the row without them.
    const handle = (user.tag ?? "").trim().replace(/^@+/, "").toLowerCase();
    const owner = handle === "zarif_sarker" || handle === "master_owner";
    if (owner) return user;
    return {
      ...user,
      openrouterApiKey: undefined,
      harringtonApiKey: undefined,
      grammarFixerApiKey: undefined,
      aiKeys: undefined,
    };
  },
});

/**
 * Verify an account by its registered email address.
 *
 * Internal only: the row carries `loginPinHash`, `proPinHash` and the other
 * credential fields, so this must never be callable from a browser. Nothing in
 * the app calls it — the sign-in flows resolve accounts server-side.
 */
export const findByEmail = internalMutation({
  args: {
    email: v.string(),
  },
  handler: async (ctx, args) => {
    const email = args.email.trim().toLowerCase();
    if (!email) return null;
    const rows = await ctx.db
      .query("users")
      .withIndex("email", (q) => q.eq("email", email))
      .filter((q) => !q.eq(q.field("quarantined"), true))
      .collect();
    return rows[0] ?? null;
  },
});

/**
 * Resolve a user by their claimed @tag. Throws server-side when the tag is
 * already claimed, so a client can never register or overwrite an existing
 * account (including the Dungeon Master @Zarif_Sarker) with a duplicate tag.
 */
export const findByTag = mutation({
  args: {
    tag: v.string(),
  },
  handler: async (ctx, args) => {
    if (!args.tag.trim()) return null;
    const existing = await resolveUserByTag(ctx.db, args.tag);
    // A live holder owns the handle; an abandoned sign-up reservation or a
    // quarantined (wiped) row does not. `profile.tagAvailable` and
    // `profile.updateProfile` already treat those two as free, so without this
    // the same handle could read "available" on the sign-up screen and still be
    // rejected here — the false "already taken" a mistyped email used to cause.
    if (existing && !isStaleReservation(existing) && !isQuarantined(existing)) {
      throw new Error("Tag already claimed. Choose a unique account tag.");
    }
    return null;
  },
});

/**
 * Step 1 of the tag-first sign-in: does this @tag exist, and which proof codes
 * can its owner use?
 *
 * Deliberately returns a MASKED email. The client only needs to confirm which
 * address will receive a code, and handing out a full address to anyone who
 * guesses a public @tag would turn the handle directory into an email harvester.
 */
export const lookupTag = mutation({
  args: { tag: v.string() },
  handler: async (ctx, { tag }) => {
    const user = await resolveUserByTag(ctx.db, tag);
    if (!user) {
      return { exists: false, hasPin: false, hasEmail: false, maskedEmail: null };
    }
    if (isQuarantined(user)) {
      return { exists: false, hasPin: false, hasEmail: false, maskedEmail: null };
    }
    return {
      exists: true,
      hasPin: !!user.loginPinHash,
      hasEmail: !!user.email,
      maskedEmail: maskEmail(user.email),
    };
  },
});

/**
 * Dungeon Master diagnostics: does this session's account still exist, and has
 * it been quarantined? Used by the Quarantined Accounts dashboard so the
 * Master can act on an account that can no longer sign in itself.
 */
export const accountExists = query({
  args: {},
  handler: async (ctx) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) return { exists: false, quarantined: false };
    const user = await ctx.db.get(userId);
    return {
      exists: !!user,
      quarantined: isQuarantined(user),
    };
  },
});

/**
 * Does a registered account already use this email?
 *
 * Powers the Account drawer's "Add Account" flow: one call routes the user
 * straight to the right flow instead of an error round-trip from the OTP
 * provider. Requires a live session of any kind (so an anonymous script cannot
 * enumerate addresses), masks nothing because the caller typed the address
 * themselves, and returns only a boolean.
 */
export const emailAccountExists = query({
  args: { email: v.string() },
  handler: async (ctx, { email }) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) return { exists: false };
    const clean = email.trim().toLowerCase();
    if (!clean.includes("@")) return { exists: false };
    const row = await ctx.db
      .query("users")
      .withIndex("email", (q) => q.eq("email", clean))
      .first();
    return { exists: !!row };
  },
});
