/**
 * PASSWORDLESS MAGIC LINK — shared client/server contract.
 *
 * The link a member receives is exactly:
 *
 *     <APP_URL>/auth/magic?token=<TOKEN>
 *
 * `TOKEN` is 32 random bytes, hex encoded, single use and valid for fifteen
 * minutes. Only its SHA-256 digest is stored in Convex, so a database read can
 * never yield a working link.
 *
 * Verification is explicit and happens **before** the link is sent:
 *
 *   • verified (`true`)   → the e-mail is sent and the link completes sign-in;
 *   • unverified (`false`) → no link is sent, and the status view shows the
 *     sentence below verbatim, in English, as specified.
 */

/** The exact English notice for an unverified target address. */
export const MAGIC_LINK_UNVERIFIED_MESSAGE =
  "Your email account was not verified, so this returned false. Please try with a verified email account.";

/** Route that consumes the link. */
export const MAGIC_LINK_PATH = "/auth/magic";

/** Query-parameter name carried on that route. */
export const MAGIC_LINK_TOKEN_PARAM = "token";

/** Display copy shared by the auth screen and the status view. */
export const MAGIC_LINK_SENT_TITLE = "Check your inbox";

export const MAGIC_LINK_SENT_BODY =
  "A one-time sign-in link is on its way. Open it on this device within 15 minutes to finish signing in. The link works once and is then retired.";

/** Build the absolute link the server puts in the e-mail. */
export function buildMagicLink(appUrl: string, token: string): string {
  const base = appUrl.replace(/\/+$/, "");
  return `${base}${MAGIC_LINK_PATH}?${MAGIC_LINK_TOKEN_PARAM}=${encodeURIComponent(token)}`;
}
