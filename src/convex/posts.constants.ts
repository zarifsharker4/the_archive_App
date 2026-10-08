// Relay cap: base64 payloads are mirrored into the Convex document only when
// the compressed bytes are small enough to stay well under the 1MB limit.
// Larger drops are NOT device-bound — their bytes go to Convex Storage
// (`files.ts`) and download from any device; the inline payload is just the
// small-file fallback.
export const MAX_PAYLOAD_B64 = 850_000;
export const MAX_THUMB_B64 = 150_000;
