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
