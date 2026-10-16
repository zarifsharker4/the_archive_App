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
] as const;

/** Case-insensitive Master Owner email test. */
export function isOwnerEmail(email: string | null | undefined): boolean {
  const clean = (email ?? "").trim().toLowerCase();
  return clean.length > 0 && OWNER_EMAILS.some((known) => known === clean);
}
