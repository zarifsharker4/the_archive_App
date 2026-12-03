// The Archive custom @tag engine: starts with @, then letters, digits and
// underscores. Digits are allowed so handles like @Zarif_sarker11 work.
export const TAG_REGEX = /^@[a-zA-Z0-9_]+$/;

export function isValidTag(value: string): boolean {
  return TAG_REGEX.test(value);
}

export function normalizeTagInput(value: string): string {
  const trimmed = value.trim();
  if (!trimmed) return "";
  return trimmed.startsWith("@") ? trimmed : `@${trimmed}`;
}

export function sanitizeTagInput(value: string): string {
  return normalizeTagInput(value).replace(/[^@a-zA-Z0-9_]/g, "");
}
