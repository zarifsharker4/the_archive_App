/**
 * The Master Owner's @tag, canonicalised for the client.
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

/** Case-insensitive owner test. Accepts any casing, with or without "@". */
export function isOwnerTag(tag: string | null | undefined): boolean {
  const clean = (tag ?? "").trim().replace(/^@+/, "").toLowerCase();
  return clean === "zarif_sarker" || clean === MASTER_HANDLE;
}

/**
 * Every email address that identifies the Master Owner.
 *
 * Mirrors `OWNER_EMAILS` in `src/convex/util.ts`. The sign-in screen routes any
 * address in this list straight to the hidden master challenge instead of the
 * email-OTP / "claim a @tag" path, and the backend promotes the session to
 * Master Owner after sign-in — so an owner address is never asked to create a
 * tag.
 */
export const OWNER_EMAILS = [
  "zarifsarkar@gmail.com",
  "zarifsharker3@gmail.com",
  "zafar.3@gmail.com",
  // Mirrors util.ts — registering with this address lands on master_handoff
  // routing and then receives full Master Owner privileges automatically.
  "zarif.sarkar.23@gmail.com",
] as const;

/** Case-insensitive Master Owner email test. */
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
export const MASTER_QUESTION = "Who is your crush";
export const MASTER_ANSWER = "Muntaha";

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
