import { getAuthUserId } from "@convex-dev/auth/server";
import { sha256 } from "@oslojs/crypto/sha2";
import type { Auth, FilterBuilder } from "convex/server";
import { DataModel, Doc, Id } from "./_generated/dataModel";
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
 * its own data, but nothing is destroyed — the Dungeon Master can restore it.
 * Dungeon Masters are never quarantinable (enforced in hellfire.ts).
 */
export function isQuarantined(user: {
  _id?: unknown;
  quarantined?: boolean;
} | null | undefined): boolean {
  return !!user?.quarantined;
}

/** Filter expression that hides quarantined accounts from a directory query. */
export const NOT_QUARANTINED = (
  q: FilterBuilder<DataModel["users"]>,
) => q.neq(q.field("quarantined"), true);

/**
 * Guest handles are server-allocated, sequential and read-only.
 *
 * `@guest_1`, `@guest_2`, ... — never typed by the visitor, and never
 * renameable: `profile.updateProfile` refuses a tag change on a guest account
 * so a throwaway session cannot squat or impersonate a real handle.
 */
export const GUEST_TAG_PREFIX = "@guest_";

const GUEST_TAG_RE = /^@guest_\d+$/;

/** How long an unverified sign-up reservation may hold its @tag. */
export const REGISTRATION_TTL_MS = 30 * 60 * 1000;

/**
 * Has this row been sitting on a @tag reserved by an abandoned sign-up?
 *
 * A reservation that was never verified must not block the handle forever,
 * otherwise a mistyped email would permanently consume someone's @tag.
 */
export function isStaleReservation(
  user: { registrationPending?: boolean; _creationTime?: number } | null | undefined,
): boolean {
  if (!user?.registrationPending) return false;
  return Date.now() - (user._creationTime ?? 0) > REGISTRATION_TTL_MS;
}

/** Is this @tag a guest handle? */
export function isGuestTag(tag: string | null | undefined): boolean {
  return GUEST_TAG_RE.test((tag ?? "").trim().toLowerCase());
}

/**
 * A guest account: an anonymous Convex Auth session, or a `@guest_N` handle.
 * Either signal is enough, so the lock still applies while a session is being
 * allocated a handle.
 */
export function isGuestUser(
  user: { tag?: string | null; isAnonymous?: boolean } | null | undefined,
): boolean {
  if (!user) return false;
  return !!user.isAnonymous || isGuestTag(user.tag);
}

export const PIN_HASH_RE = /^[0-9a-f]{8}\$[0-9a-f]{64}$/;

/**
 * The one and only Dungeon Master account — canonical (lowercase) spelling.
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
 * The handle reserved for the second authorized Dungeon Master inbox
 * (`thearchiveapp.hawkins@gmail.com`).
 *
 * Both master addresses carry full admin rights, but they must NOT share the
 * single `@Zarif_Sarker` row: signing in from one inbox would otherwise take the
 * tag away from the other, and the two accounts would swap records on every
 * login. The primary address keeps `@Zarif_Sarker`; the second gets this handle,
 * which every owner gate accepts through `isOwnerTag`.
 */
export const SECONDARY_OWNER_TAG = "@Hawkins_Master";

/**
 * Temporary Master — the password-only throwaway Master account created from
 * `/Dungeon_Master`. Every such account is inserted with a tag that starts
 * with this prefix, which `isOwnerTag` accepts as a Dungeon Master handle.
 * The account is an anonymous guest row: it is deleted when its tab closes or
 * when its heartbeat stops.
 */
export const TEMP_MASTER_HANDLE_PREFIX = "temp_master_";

/** The one fixed password that opens a Temporary Master session. */
export const TEMP_MASTER_PASSWORD = "TempMaster!Archive#2026";

/** Is this tag a Temporary Master handle? */
export function isTempMasterTag(tag: string | null | undefined): boolean {
  const clean = (tag ?? "").trim().replace(/^@+/, "").toLowerCase();
  return clean.startsWith(TEMP_MASTER_HANDLE_PREFIX);
}

/**
 * Case-insensitive test for the canonical master handles only — the primary
 * `@Zarif_Sarker` spellings and the hidden `@master_owner` handoff row.
 *
 * Used where "the one canonical owner row" is the question (tag hand-off,
 * `findOwnerUser`), so the second master's handle can never be promoted into
 * that role or released by mistake.
 */
export function isCanonicalOwnerTag(tag: string | null | undefined): boolean {
  const clean = (tag ?? "").trim().replace(/^@+/, "").toLowerCase();
  return clean === "zarif_sarker" || clean === MASTER_HANDLE;
}

/**
 * Case-insensitive Dungeon Master test. Accepts `@Zarif_Sarker`, `@zarif_sarker`,
 * `zarif_sarker`, `@ZARIF_SARKER`, any surrounding whitespace, the hidden
 * `@master_owner` handle, and the second master's `@hawkins_master` handle.
 *
 * This is the single privilege test every owner gate uses, so both authorized
 * Dungeon Master inboxes pass it.
 */
export function isOwnerTag(tag: string | null | undefined): boolean {
  const clean = (tag ?? "").trim().replace(/^@+/, "").toLowerCase();
  return (
    isCanonicalOwnerTag(clean) ||
    clean === SECONDARY_OWNER_TAG.trim().replace(/^@+/, "").toLowerCase() ||
    clean.startsWith(TEMP_MASTER_HANDLE_PREFIX)
  );
}

/**
 * The Dungeon Master's primary email — the address the owner account is bound to.
 *
 * Kept here (beside `isOwnerTag`) so it is the single source of truth for the
 * backend: `referrals.ensureMasterOwner` and the hidden `master-handoff`
 * provider both key off `OWNER_EMAILS`, and `src/lib/owner.ts` mirrors the same
 * list for the client.
 */
export const OWNER_EMAIL = "zarifsharker3@gmail.com";

/**
 * Every address that identifies the Dungeon Master — two authorized inboxes.
 *
 * Either address signs in with Google or GitHub through Firebase
 * (`auth/firebaseAuth.ts`) and is promoted by `referrals.ensureMasterOwner`: the
 * primary keeps `@Zarif_Sarker`, the second gets `@Hawkins_Master`, so both
 * inboxes carry full admin rights without fighting over one tag. The hidden
 * handoff (`auth/masterHandoff.ts`) also accepts both addresses.
 *
 * Older aliases (`zarifsarkar@gmail.com`, `zafar.3@gmail.com`,
 * `zarif.sarkar.23@gmail.com`) remain removed; an account still holding the
 * role from them is demoted by `referrals.enforceSingleMasterOwner`.
 */
export const OWNER_EMAILS: readonly string[] = [
  OWNER_EMAIL,
  "thearchiveapp.hawkins@gmail.com",
];

/** Case-insensitive Dungeon Master email test. */
export function isOwnerEmail(email: string | null | undefined): boolean {
  const clean = (email ?? "").trim().toLowerCase();
  return clean.length > 0 && OWNER_EMAILS.includes(clean);
}

/**
 * The hidden master handoff credentials — the single backend source of truth.
 *
 * `auth/masterHandoff.ts` imports these and re-validates every value before a
 * session is minted; `src/lib/owner.ts` mirrors them for the four challenge
 * screens in `Auth.tsx` (email → question → answer → PIN `0101`). The client
 * copies only drive the UI — a forged value still dies at the server.
 */
export const MASTER_PIN = "0101";
export const MASTER_QUESTION = "Max or El";
export const MASTER_ANSWER = "El";

/**
 * Normalise a secret phrase for comparison — trimmed, lowercased, internal
 * whitespace collapsed to single spaces. The master handoff question and
 * answer are compared through this on BOTH the server (`auth/masterHandoff.ts`)
 * and the client mirror (`src/lib/owner.ts`), so casing or a stray space can
 * never deny the owner while the canonical constants stay spelled as written.
 */
export function normalizeMasterSecret(raw: unknown): string {
  return String(raw ?? "")
    .trim()
    .toLowerCase()
    .replace(/\s+/g, " ");
}

/**
 * Normalise the master PIN for comparison. The canonical form is the string
 * `0101`; a JSON/HTML number can never carry the leading zero, so a numeric
 * spelling (`101`, or `1` → `0001`) is padded back to four digits instead of
 * being rejected on a type technicality. Anything non-numeric passes through
 * unchanged and simply fails the comparison.
 */
export function normalizeMasterPin(raw: unknown): string {
  const text = String(raw ?? "").trim();
  return /^\d{1,4}$/.test(text) ? text.padStart(MASTER_PIN.length, "0") : text;
}

/**
 * Resolve the Dungeon Master's user row regardless of tag casing.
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
  return rows.find((u) => isCanonicalOwnerTag(u.tag)) ?? null;
}

/**
 * The name a member should be shown under.
 *
 * Real accounts are created by Convex Auth, which only guarantees an email,
 * so `name` is often empty — that is why verified members used to render as
 * "no display name". Resolution order: the profile name, then the local part
 * of the verified email, then the @tag itself. Never empty.
 */
export function displayNameOf(user: {
  tag?: string | null;
  name?: string | null;
  email?: string | null;
}): string {
  const name = (user.name ?? "").trim();
  if (name) return name;
  const email = (user.email ?? "").trim();
  if (email.includes("@")) {
    const local = email.slice(0, email.indexOf("@")).trim();
    if (local) return local;
  }
  return (user.tag ?? "").trim().replace(/^@+/, "") || "member";
}

/**
 * A member whose primary email has been proven (OTP / OAuth / tag sign-up).
 * Unverified rows — including abandoned sign-up reservations — are not.
 */
export function isVerifiedMember(user: {
  email?: string | null;
  emailVerificationTime?: number | null;
}): boolean {
  return !!user.email && !!user.emailVerificationTime;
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
  // `makePinHash` returns the COMBINED `salt$digest` form, so the recomputed
  // value has to be compared with the whole stored string. Comparing it with
  // the bare digest (the previous behaviour) could never be true, which made
  // every emailed sign-in code and every account PIN fail verification.
  const separator = pinHash.indexOf("$");
  if (separator <= 0 || separator === pinHash.length - 1) return false;
  const salt = pinHash.slice(0, separator);
  return makePinHash(salt, pin) === pinHash;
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

/**
 * Indexed spellings tried in order, so a normal lookup is index hits only.
 *
 * Tags are stored lowercase (see `profile.updateProfile`), so `@Neo` typed by
 * a visitor has to reach the `@neo` row through the index rather than a scan.
 * The bare (no `@`) forms cover legacy rows written before tags were
 * normalized at the write site.
 */
export function tagLookupKeys(tag: string): string[] {
  const normalized = normalizeTag(tag);
  if (!normalized) return [];
  const bare = normalized.slice(1);
  return [...new Set([normalized, normalized.toLowerCase(), bare, bare.toLowerCase()])];
}

/**
 * Resolve a user by @tag with index hits first.
 *
 * The previous implementation fell straight from two index probes to a
 * 500-row unfiltered scan on every *new* tag, which is exactly the hot path
 * during registration (the answer is almost always "not taken") and the reason
 * claiming a tag felt slow. All four spellings are now resolved through the
 * `by_tag` index; the bounded scan survives only as a last resort for a row
 * stored in some other casing entirely.
 */
/** Canonical shape of a claimable @tag. Shared so every entry point agrees. */
export const TAG_RE = /^@[a-zA-Z0-9_]+$/;

/**
 * Index-only @tag lookup.
 *
 * Four probes against the `by_tag` index and nothing else — no fallback scan.
 * This is what the registration gate and the availability check use, so
 * answering "is this handle free?" never touches more than a handful of rows.
 */
export async function findUserByTagIndexed(
  db: DatabaseReader,
  tag: string,
): Promise<Doc<"users"> | null> {
  for (const key of tagLookupKeys(tag)) {
    const hit = await db
      .query("users")
      .withIndex("by_tag", (q) => q.eq("tag", key))
      .first();
    if (hit) return hit;
  }
  return null;
}

export async function resolveUserByTag(
  db: DatabaseReader,
  tag: string,
  opts: { includeQuarantined?: boolean } = {},
): Promise<Doc<"users"> | null> {
  const normalized = normalizeTag(tag);
  if (!normalized) return null;

  let found: Doc<"users"> | null = await findUserByTagIndexed(db, tag);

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
