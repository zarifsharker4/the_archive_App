import { getAuthUserId } from "@convex-dev/auth/server";
import { sha256 } from "@oslojs/crypto/sha2";
import type { Auth } from "convex/server";
import { Doc, Id } from "./_generated/dataModel";
import { DatabaseReader } from "./_generated/server";

export type AuthedCtx = { auth: Auth; db: DatabaseReader };

/** Resolve the signed-in user; throws when there is no session. */
export async function requireUser(ctx: AuthedCtx) {
  const userId = await getAuthUserId(ctx);
  if (!userId) throw new Error("Sign in required");
  const user = await ctx.db.get(userId);
  if (!user) throw new Error("Sign in required");
  // A quarantined account is signed out and locked out even if a session
  // somehow survives: it must not be able to read or write anything.
  if (isQuarantined(user)) {
    throw new Error("This account has been quarantined and cannot be used");
  }
  return { userId, user } as { userId: Id<"users">; user: Doc<"users"> };
}

/**
 * A quarantined account is invisible to every other member and locked out of
 * its own data, but nothing is destroyed — the Master Owner can restore it.
 * Master Owners are never quarantinable (enforced in hellfire.ts).
 */
export function isQuarantined(user: {
  _id?: unknown;
  quarantined?: boolean;
} | null | undefined): boolean {
  return !!user?.quarantined;
}

/** Filter expression that hides quarantined accounts from a directory query. */
export const NOT_QUARANTINED = (q: any) => q.neq(q.field("quarantined"), true);

export const PIN_HASH_RE = /^[0-9a-f]{8}\$[0-9a-f]{64}$/;

/**
 * The one and only Master Owner account — canonical (lowercase) spelling.
 *
 * `users.findByTag` lowercases a claimed handle before its duplicate check, so
 * every newly registered @tag is stored lowercase; the row that actually
 * carries `role: "master_owner"` is `@zarif_sarker`. The capitalised
 * `@Zarif_Sarker` spelling is only ever the *display* form.
 *
 * Every owner check in the backend must therefore compare case-insensitively.
 * A case-sensitive `tag === "@Zarif_Sarker"` was the reason the real owner was
 * denied his own admin surfaces: the guard could never match his stored row.
 */
export const OWNER_TAG = "@Zarif_Sarker";

/** The lowercase spelling the owner's row is actually stored under. */
export const OWNER_TAG_LOWER = "@zarif_sarker";

/**
 * The handle the hidden master access path materialises
 * (`auth/masterHandoff.ts` inserts `tag: "@master_owner"`).
 *
 * It MUST be recognised as an owner here. `loginPin`/`masterHandoff` used to
 * mint a `@master_owner` row that no `isOwnerTag` check would ever match, so
 * the only way in produced an account with zero privileges — every owner gate
 * (`ownerDeleteDrop`, `masterApiKey.*`, `hellfire.*`, the Master Dashboard)
 * rejected the very session the backdoor had just created.
 */
export const MASTER_HANDLE = "master_owner";

/**
 * Case-insensitive Master Owner test. Accepts `@Zarif_Sarker`, `@zarif_sarker`,
 * `zarif_sarker`, `@ZARIF_SARKER`, any surrounding whitespace, and the hidden
 * `@master_owner` handle.
 */
export function isOwnerTag(tag: string | null | undefined): boolean {
  const clean = (tag ?? "").trim().replace(/^@+/, "").toLowerCase();
  return clean === "zarif_sarker" || clean === MASTER_HANDLE;
}

/**
 * Resolve the Master Owner's user row regardless of tag casing.
 *
 * Tries the indexed exact spellings first (the common case) and only then
 * falls back to a bounded scan, so a row stored in any other casing still
 * resolves instead of silently denying the owner.
 */
export async function findOwnerUser(
  db: DatabaseReader,
): Promise<Doc<"users"> | null> {
  for (const spelling of [OWNER_TAG_LOWER, OWNER_TAG, `@${MASTER_HANDLE}`]) {
    const hit = await db
      .query("users")
      .withIndex("by_tag", (q) => q.eq("tag", spelling))
      .first();
    if (hit) return hit;
  }
  const rows = await db.query("users").take(1000);
  return rows.find((u) => isOwnerTag(u.tag)) ?? null;
}

/**
 * Partially mask an email for display (`zarifsharker3@gmail.com` →
 * `z•••••••••••3@gmail.com`). Used by the tag-first sign-in screen so a caller
 * can confirm *which* address will receive a code without the server ever
 * handing out a full address to someone who only guessed a public @tag.
 */
export function maskEmail(email: string | null | undefined): string | null {
  const value = (email ?? "").trim();
  const at = value.indexOf("@");
  if (at <= 0) return null;
  const local = value.slice(0, at);
  const domain = value.slice(at);
  if (local.length <= 2) return `${local[0] ?? ""}••${domain}`;
  return `${local[0]}${"•".repeat(Math.min(local.length - 2, 8))}${local.slice(-1)}${domain}`;
}

/**
 * Deterministic (unsalted) digest of a login PIN, used as an index key.
 *
 * Salted hashes cannot be searched, so `loginPin.findAccountByPin` used to
 * scan thousands of rows per PIN attempt. This digest is stable across rows, so
 * the lookup becomes an index hit; the salted `loginPinHash` is still what
 * actually verifies the PIN. The 4-digit space is tiny either way, so this
 * reveals nothing that brute-forcing a leaked salted hash would not.
 *
 * MUST stay byte-identical to `makePinLookup` in `src/lib/pin.ts`.
 */
export function pinLookup(pin: string): string {
  const bytes = new TextEncoder().encode(`archive-login-pin:${pin}`);
  return Array.from(sha256(bytes))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

export function makePinHash(salt: string, pin: string): string {
  const bytes = new TextEncoder().encode(salt + pin);
  const hex = Array.from(sha256(bytes))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
  return `${salt}$${hex}`;
}

export function pinHashMatches(pinHash: string, pin: string): boolean {
  const [salt, hash] = pinHash.split("$");
  if (!salt || !hash) return false;
  return makePinHash(salt, pin) === hash;
}

export function threadKeyOf(a: Id<"users">, b: Id<"users">): string {
  return [a, b].sort().join(":");
}

/**
 * Canonical @tag spelling. Users type `neo`, `@Neo` or ` @neo ` — all three
 * must resolve to the one stored profile, so every entry point normalizes the
 * tag before it reaches the index lookup.
 */
export function normalizeTag(tag: string): string {
  const trimmed = tag.trim().replace(/^@+/, "");
  return trimmed ? `@${trimmed}` : "";
}

export async function resolveUserByTag(
  db: DatabaseReader,
  tag: string,
  opts: { includeQuarantined?: boolean } = {},
): Promise<Doc<"users"> | null> {
  const normalized = normalizeTag(tag);
  if (!normalized) return null;

  // Case-sensitive exact hit first (indexed), then a case-insensitive sweep so
  // @Zarif_Sarker still resolves when someone types @zarif_sarker.
  let found = await db
    .query("users")
    .withIndex("by_tag", (q) => q.eq("tag", normalized))
    .first();

  // Legacy rows may have been written without the leading "@".
  if (!found) {
    found = await db
      .query("users")
      .withIndex("by_tag", (q) => q.eq("tag", normalized.slice(1)))
      .first();
  }

  if (!found) {
    // Bounded, unfiltered scan: comparing a field against `undefined` inside a
    // `.filter()` is the kind of expression that can throw at runtime, and a
    // thrown error in a mutation surfaces to the client as the opaque
    // "Server Error / Called by client". A plain scan cannot fail.
    const lower = normalized.toLowerCase();
    const candidates = await db.query("users").take(500);
    found =
      candidates.find(
        (u) => normalizeTag(u.tag ?? "").toLowerCase() === lower,
      ) ?? null;
  }

  if (!found) return null;
  // Default: a quarantined profile is unreachable by tag. Admin paths pass
  // `includeQuarantined` so the Master can still find and restore it.
  if (isQuarantined(found) && !opts.includeQuarantined) return null;
  return found;
}
