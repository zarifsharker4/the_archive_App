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

/** Case-insensitive owner test. Accepts any casing, with or without "@". */
export function isOwnerTag(tag: string | null | undefined): boolean {
  return (tag ?? "").trim().replace(/^@+/, "").toLowerCase() === "zarif_sarker";
}
