import { sha256 } from "@oslojs/crypto/sha2";

export const PIN_LENGTH = 4;

export function randomSalt(): string {
  const bytes = new Uint8Array(4);
  crypto.getRandomValues(bytes);
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

function sha256Hex(input: string): string {
  const bytes = new TextEncoder().encode(input);
  return Array.from(sha256(bytes))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

/** `${salt}$${sha256(salt + pin)}` — same format the Convex backend validates. */
export function makePinHash(pin: string, salt = randomSalt()): string {
  return `${salt}$${sha256Hex(salt + pin)}`;
}

export function isValidPin(pin: string): boolean {
  return new RegExp(`^\\d{${PIN_LENGTH}}$`).test(pin);
}
