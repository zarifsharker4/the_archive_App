// Relay cap: base64 payloads are mirrored into Convex only when the compressed
// bytes are small enough to stay well under the 1MB document limit. Larger
// drops stay on-device in the uploader's local vault ("on-device only").
export const MAX_PAYLOAD_B64 = 850_000;
export const MAX_THUMB_B64 = 150_000;
