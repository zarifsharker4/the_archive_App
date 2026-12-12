import { isValidEmail } from "./email";

/**
 * Client-side validation for the sign-in screen.
 *
 * These checks only decide whether a request is worth sending and what to tell
 * the visitor before it is sent. Firebase remains the authority on whether an
 * address, password or phone number is accepted, and its errors are mapped to
 * human-readable copy in `firebase-auth.ts`.
 */

/** Firebase Authentication's minimum password length. */
export const MIN_PASSWORD_LENGTH = 6;

/** The country codes offered by the Phone (SMS) step, default first. */
export const PHONE_COUNTRIES: readonly {
  code: string;
  label: string;
  /** Example national-format number shown as the input placeholder. */
  placeholder: string;
}[] = [
  { code: "+880", label: "Bangladesh (+880)", placeholder: "1712 345678" },
  { code: "+1", label: "United States / Canada (+1)", placeholder: "555 123 4567" },
  { code: "+44", label: "United Kingdom (+44)", placeholder: "7400 123456" },
  { code: "+91", label: "India (+91)", placeholder: "98765 43210" },
  { code: "+92", label: "Pakistan (+92)", placeholder: "300 1234567" },
  { code: "+971", label: "United Arab Emirates (+971)", placeholder: "50 123 4567" },
  { code: "+61", label: "Australia (+61)", placeholder: "412 345 678" },
  { code: "+49", label: "Germany (+49)", placeholder: "1512 3456789" },
  { code: "+33", label: "France (+33)", placeholder: "6 12 34 56 78" },
  { code: "+65", label: "Singapore (+65)", placeholder: "8123 4567" },
  { code: "+81", label: "Japan (+81)", placeholder: "90 1234 5678" },
];

/** True when the value looks like an address worth sending to Firebase. */
export function isValidEmailAddress(value: string): boolean {
  return isValidEmail(value.trim().toLowerCase());
}

/**
 * The problem with an email/password pair, or `null` when it can be submitted.
 *
 * A sign-in only requires both fields. Creating an account additionally requires
 * Firebase's minimum password length, which is explained before submission
 * rather than after the request comes back rejected.
 */
export function emailPasswordProblem(
  email: string,
  password: string,
  mode: "signIn" | "signUp",
): string | null {
  if (!isValidEmailAddress(email)) {
    return "Enter a valid email address, like you@example.com.";
  }
  if (!password) {
    return "Enter your password.";
  }
  if (mode === "signUp" && password.length < MIN_PASSWORD_LENGTH) {
    return `Use at least ${MIN_PASSWORD_LENGTH} characters for your password.`;
  }
  return null;
}

/**
 * Normalise a phone number to E.164 (`+<country><national digits>`).
 *
 * A number typed with its own `+` country code is used as-is. Otherwise the
 * selected dial code is prepended and the national trunk `0` is dropped, so a
 * Bangladeshi `01712 345678` with `+880` becomes `+8801712345678`.
 */
export function toE164(countryCode: string, nationalNumber: string): string | null {
  const raw = nationalNumber.trim();
  if (!raw) return null;

  if (raw.startsWith("+")) {
    const digits = raw.replace(/\D/g, "");
    return /^[1-9]\d{7,14}$/.test(digits) ? `+${digits}` : null;
  }

  const dialCode = countryCode.trim();
  if (!/^\+\d{1,4}$/.test(dialCode)) return null;
  const nationalDigits = raw.replace(/\D/g, "").replace(/^0+/, "");
  if (!nationalDigits) return null;

  const full = `${dialCode}${nationalDigits}`;
  return /^\+[1-9]\d{7,14}$/.test(full) ? full : null;
}
