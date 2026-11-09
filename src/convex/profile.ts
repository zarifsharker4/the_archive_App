import { v } from "convex/values";
import { Doc, Id } from "./_generated/dataModel";
import {
  MutationCtx,
  QueryCtx,
  mutation,
  query,
} from "./_generated/server";
import {
  GUEST_TAG_PREFIX,
  TAG_RE,
  displayNameOf,
  findUserByTagIndexed,
  isGuestUser,
  isQuarantined,
  isStaleReservation,
  isVerifiedMember,
  normalizeTag,
  requireUser,
  resolveUserByTag,
} from "./util";

const BIO_MAX = 280;
/** Display-name cap — long enough for real names, short enough for any UI. */
const NAME_MAX = 40;
/** Profile-picture data-URL budget (≈90 KB decoded) — we re-encode client-side. */
const IMAGE_MAX = 120_000;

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
  args: {
    tag: v.optional(v.string()),
    bio: v.optional(v.string()),
    /** Display name shown next to the @tag across the app. */
    name: v.optional(v.string()),
    /**
     * Profile picture as a small data URL. Send `""` to remove the picture
     * entirely; omit the argument to leave it untouched.
     */
    image: v.optional(v.string()),
  },
  handler: async (ctx, { tag, bio, name, image }) => {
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

    const patch: { tag?: string; bio?: string; name?: string; image?: string } = {};
    // Always stored lowercase, so the `by_tag` index resolves any casing a
    // visitor types without falling back to a scan.
    if (tag !== undefined) patch.tag = normalizeTag(tag).toLowerCase();
    if (bio !== undefined) {
      patch.bio = bio.trim().slice(0, BIO_MAX);
    }
    if (name !== undefined) {
      const clean = name.trim().slice(0, NAME_MAX);
      // An empty submission clears the display name (the @tag takes over).
      patch.name = clean.length > 0 ? clean : undefined;
    }
    if (image !== undefined) {
      if (image.length === 0) {
        patch.image = undefined; // explicit removal
      } else {
        if (!image.startsWith("data:image/")) {
          throw new Error("Profile pictures must be image files");
        }
        if (image.length > IMAGE_MAX) {
          throw new Error("That picture is too large — try a smaller crop");
        }
        patch.image = image;
      }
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
    if (!found || isQuarantined(found)) return null;
    // Public profile surface: anyone (signed in or not) can resolve a handle
    // here, so the stored provider credentials must never travel with it. This
    // mirrors the `getMe` boundary below; the Master's keys are only readable
    // through the Master-gated `masterApiKey` queries.
    return withoutCredentials(found);
  },
});

/**
 * Fields that must never leave the server on a public profile read.
 *
 * Beyond the provider API keys this covers every PIN / one-time-code digest on
 * the row: a 4-digit PIN's salted hash and, especially, its unsalted
 * `loginPinLookup` digest are full sign-in credentials, and none of them is
 * read by any client (PIN checks happen server-side in `authTag`/`loginPin`).
 */
const PRIVATE_USER_FIELDS = [
  "openrouterApiKey",
  "harringtonApiKey",
  "aiKeys",
  "loginPinHash",
  "loginPinLookup",
  "loginPinSetAt",
  "proPinHash",
  "dailyPinHash",
  "dailyPinLastRotated",
  "tagLoginCodeHash",
  "tagLoginCodeExpiresAt",
  "tagLoginCodeSentAt",
  "hellfirePinHash",
  "secondaryOwnerPinHash",
  "ownerAccessPinHash",
  "masterProKeyHash",
] as const satisfies readonly (keyof Doc<"users">)[];

/** A user row with every stored credential field removed. */
function withoutCredentials(user: Doc<"users">): Doc<"users"> {
  const safe: Record<string, unknown> = { ...user };
  for (const field of PRIVATE_USER_FIELDS) delete safe[field];
  return safe as Doc<"users">;
}

export const getMe = query({
  args: {},
  handler: async (ctx) => {
    const { user } = await requireUser(ctx);
    // Same boundary as `users.currentUser`: a member (and a Co-Owner) never
    // receives stored provider credentials, only the Dungeon Master's own session
    // keeps them. The Master key manager reads its values from the dedicated,.
    // Master-gated `masterApiKey` queries instead of this profile row.
    const handle = (user.tag ?? "").trim().replace(/^@+/, "").toLowerCase();
    const owner = handle === "zarif_sarker" || handle === "master_owner";
    if (owner) return user;
    return withoutCredentials(user);
  },
});

/**
 * One directory row. `displayName` is resolved server-side so every client
 * (directory, DM picker, search) shows the same name for the same account.
 */
export interface DirectoryMember {
  _id: Id<"users">;
  tag: string;
  name: string;
  displayName: string;
  image?: string;
  /** Primary email was proven (OTP / OAuth) — shown as a verified badge. */
  verified: boolean;
}

/**
 * Bounded scan window for member listing and free-text search.
 *
 * Guest rows are excluded, and guests are now swept on tab close, so the real
 * member count occupies this window instead of being crowded out by hundreds
 * of `@guest_N` handles (which is what made verified accounts like `@air_pg`
 * disappear from the directory once 200 guests had signed in).
 */
const MEMBER_SCAN_LIMIT = 1000;

/** Accounts that belong in a member list at all. */
function isDiscoverable(user: Doc<"users">): boolean {
  if (!user.tag) return false;
  if (user.registrationPending) return false;
  if (isQuarantined(user)) return false;
  // Guests are temporary by definition; they are not members.
  return !isGuestUser(user);
}

function toMember(user: Doc<"users">): DirectoryMember {
  return {
    _id: user._id,
    tag: user.tag!,
    name: user.name ?? "",
    displayName: displayNameOf(user),
    image: user.image,
    verified: isVerifiedMember(user),
  };
}

/** Every account involved in a block with the caller, in either direction. */
async function blockedIds(
  ctx: QueryCtx,
  userId: Id<"users">,
): Promise<Set<Id<"users">>> {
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
  return new Set([
    ...blockedByMe.map((b) => b.blockedId),
    ...blockingMe.map((b) => b.blockerId),
  ]);
}

async function collectDirectory(
  ctx: QueryCtx,
  userId: Id<"users">,
): Promise<DirectoryMember[]> {
  const excluded = await blockedIds(ctx, userId);
  const rows = await ctx.db.query("users").take(MEMBER_SCAN_LIMIT);
  return rows
    .filter(
      (u) => u._id !== userId && !excluded.has(u._id) && isDiscoverable(u),
    )
    .map(toMember)
    .sort((a, b) =>
      a.displayName.localeCompare(b.displayName, undefined, {
        sensitivity: "base",
      }),
    );
}

// Directory for starting DMs. Excludes guests and blocked accounts.
export const listDirectory = query({
  args: {},
  handler: async (ctx) => {
    const { userId } = await requireUser(ctx);
    return await collectDirectory(ctx, userId);
  },
});

/**
 * Member search — the query behind the directory's search box.
 *
 * Resolution order:
 *   1. An exact @tag, through the `by_tag` index. This is the index-backed
 *      path, so a verified handle resolves even if it sits past the scan
 *      window.
 *   2. An exact email address, through the `email` index.
 *   3. A bounded scan matching the @tag, the display name and the local part
 *      of the primary email. This is what makes "air_pg" and the name shown
 *      on the profile both find the same account.
 *
 * Quarantined, reserved and guest rows are never returned.
 */
export const searchMembers = query({
  args: { q: v.string() },
  handler: async (ctx, { q }): Promise<DirectoryMember[]> => {
    const { userId } = await requireUser(ctx);
    const needle = q.trim().toLowerCase().replace(/^@+/, "");
    if (!needle) return await collectDirectory(ctx, userId);

    const excluded = await blockedIds(ctx, userId);
    const seen = new Set<string>();
    const results: DirectoryMember[] = [];

    const push = (user: Doc<"users"> | null) => {
      if (!user) return;
      if (seen.has(user._id)) return;
      if (user._id === userId) return;
      if (excluded.has(user._id)) return;
      if (!isDiscoverable(user)) return;
      seen.add(user._id);
      results.push(toMember(user));
    };

    // 1) Index-backed exact handle.
    push(await findUserByTagIndexed(ctx.db, needle));

    // 2) Index-backed exact email (the caller typed a full address).
    if (needle.includes("@")) {
      push(
        await ctx.db
          .query("users")
          .withIndex("email", (index) => index.eq("email", needle))
          .first(),
      );
    }

    // 3) Bounded free-text scan across handle, display name and email local
    //    part. Correctness first: every visible row is checked, so a partial
    //    handle or a display name always matches.
    const rows = await ctx.db.query("users").take(MEMBER_SCAN_LIMIT);
    for (const user of rows) {
      if (results.length >= 50) break;
      const emailLocal = (user.email ?? "").split("@")[0] ?? "";
      const haystack = `${user.tag ?? ""} ${user.name ?? ""} ${emailLocal}`
        .toLowerCase();
      if (haystack.includes(needle)) push(user);
    }

    return results.sort((a, b) =>
      a.displayName.localeCompare(b.displayName, undefined, {
        sensitivity: "base",
      }),
    );
  },
});
