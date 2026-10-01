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
  return { userId, user } as { userId: Id<"users">; user: Doc<"users"> };
}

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

export async function resolveUserByTag(
  db: DatabaseReader,
  tag: string,
): Promise<Doc<"users"> | null> {
  return await db
    .query("users")
    .withIndex("by_tag", (q) => q.eq("tag", tag))
    .first();
}
