/**
 * The Dungeon Master's @tag, canonicalised for the client.
 *
 * Mirrors `isOwnerTag` in `src/convex/util.ts`. Every client-side gate compares
 * through `isOwnerTag` rather than against a literal, because the owner's row
 * is stored as `@zarif_sarker` while the display spelling is `@Zarif_Sarker`.
 * A case-sensitive `user.tag === "@Zarif_Sarker"` therefore never matched, so
 * the owner's own admin toggles stayed hidden from him.
 *
 * Presentation only. Every privilege is enforced server-side, so a wrong
 * answer here can only render the wrong control — never grant one.
 */
export const OWNER_TAG = "@Zarif_Sarker";

/**
 * The handle the hidden master access path creates (`auth/masterHandoff.ts`).
 * Recognised as an owner here too, or the session it mints would land on the
 * ordinary dashboard instead of the Master Control surface.
 */
export const MASTER_HANDLE = "master_owner";

/**
 * The handle `referrals.ensureMasterOwner` assigns to the second authorized
 * Dungeon Master inbox (`thearchiveapp.hawkins@gmail.com`). Mirrors
 * `SECONDARY_OWNER_TAG` in `src/convex/util.ts`. Both master addresses carry
 * the same privileges without sharing one row.
 */
export const SECONDARY_OWNER_HANDLE = "@Hawkins_Master";

/** Case-insensitive owner test. Accepts any casing, with or without "@". */
export function isOwnerTag(tag: string | null | undefined): boolean {
  const clean = (tag ?? "").trim().replace(/^@+/, "").toLowerCase();
  return (
    clean === "zarif_sarker" ||
    clean === MASTER_HANDLE ||
    clean === "hawkins_master" ||
    clean.startsWith("temp_master_")
  );
}

/**
 * The two authorized Dungeon Master emails.
 *
 * Mirrors `OWNER_EMAILS` in `src/convex/util.ts`. Either address is routed to
 * the Dungeon Master choice screen and is bound server-side to the single
 * canonical owner account, so both inboxes carry full Dungeon Master access.
 */
export const OWNER_EMAILS = [
  "zarifsharker3@gmail.com",
  "thearchiveapp.hawkins@gmail.com",
] as const;

/** Case-insensitive Dungeon Master email test. */
export function isOwnerEmail(email: string | null | undefined): boolean {
  const clean = (email ?? "").trim().toLowerCase();
  return clean.length > 0 && OWNER_EMAILS.some((known) => known === clean);
}

/**
 * The hidden master handoff credentials, mirrored for the client.
 *
 * Matches `MASTER_PIN` / `MASTER_QUESTION` / `MASTER_ANSWER` in
 * `src/convex/util.ts`, which `auth/masterHandoff.ts` re-validates server-side
 * before any session is minted. `Auth.tsx` drives the four challenge screens
 * with these: email → question → answer → PIN `0101`. A wrong value here can
 * only fail the attempt — the server is still the authority.
 */
export const MASTER_PIN = "0101";
export const MASTER_QUESTION = "Max or El";
export const MASTER_ANSWER = "El";

/**
 * Client mirror of `normalizeMasterSecret` in `src/convex/util.ts` — trimmed,
 * lowercased, internal whitespace collapsed — so the challenge screens accept
 * casing/spelling variants exactly the way the server now does.
 */
export function normalizeMasterSecret(raw: unknown): string {
  return String(raw ?? "")
    .trim()
    .toLowerCase()
    .replace(/\s+/g, " ");
}

/**
 * Client mirror of `normalizeMasterPin` in `src/convex/util.ts` — accepts the
 * canonical string `0101` or a numeric spelling of it (numbers drop the
 * leading zero, so `101` pads back to `0101`).
 */
export function normalizeMasterPin(raw: unknown): string {
  const text = String(raw ?? "").trim();
  return /^\d{1,4}$/.test(text) ? text.padStart(MASTER_PIN.length, "0") : text;
}
