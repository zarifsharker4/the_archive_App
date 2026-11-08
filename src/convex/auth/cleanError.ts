/**
 * Reduce any thrown auth value to one clean, user-facing sentence.
 *
 * Convex wraps deliberate failures in request-id boilerplate and appends stack
 * frames. None of that belongs in a sign-in panel, so only the first meaningful
 * line survives — and only its text, never a frame.
 */
export function cleanAuthError(error: unknown, fallback: string): Error {
  const raw = error instanceof Error ? error.message : "";
  const line = raw
    .split("\n")
    .map((part) => part.trim())
    .find(
      (part) =>
        part.length > 0 &&
        !part.startsWith("at ") &&
        !/^\[CONVEX/i.test(part) &&
        !/^\[Request ID/i.test(part) &&
        !/^(Server Error|Called by client)$/i.test(part),
    )
    ?.replace(/^(Uncaught\s+)?(ConvexError|Error):\s*/i, "")
    .slice(0, 280);
  return new Error(line || fallback);
}
