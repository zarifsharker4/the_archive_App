import { getAuthUserId } from "@convex-dev/auth/server";
import { v } from "convex/values";
import { query } from "./_generated/server";
import { isOwnerTag, isQuarantined } from "./util";

/**
 * Download links for the web footer.
 *
 * The Archive APK is public: everybody gets that URL. The Vecna APK is for the
 * Dungeon Master only, so its URL is decided HERE, on the server, and is simply
 * absent (`null`) for anyone else. A guest, a Standard member or an Ultra
 * member therefore never receives the link — hiding a button in the browser
 * would not be enough, and this does not rely on it.
 */

/** Rolling release asset: always the newest Archive build. */
export const ARCHIVE_APK_URL =
  "https://github.com/zarifsharker4/the_archive_App/releases/download/apk-latest/TheArchive-android.apk";

/** Rolling release asset: always the newest Vecna build. Owner only. */
export const VECNA_APK_URL =
  "https://github.com/zarifsharker4/vecna/releases/download/apk-latest/Vecna-debug.apk";

export const links = query({
  args: {},
  handler: async (ctx) => {
    const userId = await getAuthUserId(ctx);
    const user = userId ? await ctx.db.get(userId) : null;
    // The same server-side rule every owner surface uses: the Dungeon Master
    // tag (case-insensitive) and nobody else.
    const owner = !!user && !isQuarantined(user) && isOwnerTag(user.tag);
    return {
      archive: ARCHIVE_APK_URL,
      vecna: owner ? VECNA_APK_URL : null,
      isOwner: owner,
    };
  },
});
