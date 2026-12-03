import { ConvexError } from "convex/values";

/**
 * Turn a thrown Convex error into text a person can act on.
 *
 * Why this module exists: a production deployment never sends a thrown error's
 * message to the browser. What the client receives instead is the redacted
 * hybrid stack trace
 *
 *     [CONVEX A(chat:send)] [Request ID: …] Server Error
 *       Called by client
 *
 * and *that* is what an error handler sees in `error.message` — which is how
 * every deliberate, carefully worded failure in `convex/chat.ts` (a rejected
 * provider key, an unconfigured assistant, a rate limit) ended up rendered in
 * the panels as the useless "Server Error". The real text is carried
 * separately, in `ConvexError.data`, and survives production redaction, so a
 * caller must read the data rather than the message.
 *
 * `errorText` therefore returns:
 *   - `ConvexError.data` (string, Error, or an object with a `message`) when it
 *     holds something readable — the server's own explanation;
 *   - otherwise the first non-boilerplate line of `error.message`, which is what
 *     a *dev* deployment's leaked stack trace gives us ("Uncaught ConvexError:
 *     …"), and what a plain client-side `Error` gives us;
 *   - `null` when the only thing available is boilerplate, so the caller can
 *     supply its own sentence instead of showing "Server Error" to a user.
 *
 * It never throws: an unreadable error is a formatting problem, not a reason to
 * crash an error handler.
 */

/** Boilerplate Convex adds, which carries no information for a user. */
function strip(prefix: string): string {
  return prefix
    .replace(/^\[CONVEX [A-Za-z?]*\([^)]*\)\]\s*/, "")
    .replace(/^\[Request ID:[^\]]*\]\s*/i, "")
    .replace(/^Uncaught\s+[A-Za-z]*Error:\s*/i, "")
    .replace(/\s*Called by client\s*$/i, "")
    .trim();
}

/** True when a line says nothing a user can use. */
function isBoilerplate(line: string): boolean {
  return (
    line.length === 0 ||
    /^server error\b/i.test(line) ||
    /^uncaught\b/i.test(line) ||
    /^an error occurred\b/i.test(line)
  );
}

/** The first meaningful line of a message, skipping frames and boilerplate. */
function meaningfulLine(raw: string): string | null {
  const lines = raw
    .split("\n")
    .map((line) => strip(line.trim()))
    .filter((line) => line.length > 0 && !/^at\s/.test(line));

  for (const line of lines) {
    if (!isBoilerplate(line)) return line;
  }
  // Everything was boilerplate except a bare "Server Error" — unless the whole
  // message was, which is the caller's cue to use its own wording.
  return null;
}

/** Read the payload a `ConvexError` carries across the wire. */
function payloadText(data: unknown): string | null {
  if (typeof data === "string") return meaningfulLine(data);
  if (data instanceof Error) return meaningfulLine(data.message);
  if (data && typeof data === "object") {
    const message = (data as { message?: unknown }).message;
    if (typeof message === "string") return meaningfulLine(message);
  }
  return null;
}

/** The most useful text a thrown value can offer, or `null` if it has none. */
export function errorText(error: unknown): string | null {
  if (error === null || error === undefined) return null;

  // ConvexError is what a server's deliberate failure arrives as; `data` is the
  // half that survives production redaction.
  const carried =
    error instanceof ConvexError
      ? error.data
      : (error as { data?: unknown }).data;
  const fromPayload = payloadText(carried);
  if (fromPayload) return fromPayload;

  if (typeof error === "string") return meaningfulLine(error);
  if (error instanceof Error) return meaningfulLine(error.message);
  return null;
}

/** `errorText`, with a human sentence to fall back on. */
export function errorMessage(error: unknown, fallback: string): string {
  return errorText(error) ?? fallback;
}
