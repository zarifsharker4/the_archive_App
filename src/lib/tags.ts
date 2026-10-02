// The Archive custom @tag engine: starts with @, letters and underscores only.
export const TAG_REGEX = /^@[a-zA-Z_]+$/;

export function isValidTag(value: string): boolean {
  return TAG_REGEX.test(value);
}

export function normalizeTagInput(value: string): string {
  const trimmed = value.trim();
  if (!trimmed) return "";
  return trimmed.startsWith("@") ? trimmed : `@${trimmed}`;
}

export function sanitizeTagInput(value: string): string {
  return normalizeTagInput(value).replace(/[^@a-zA-Z_]/g, "");
}
