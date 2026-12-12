/**
 * Chat timestamp formatting.
 *
 * The DM list wants a glanceable "when", a thread wants a clock next to the
 * bubble, and the feed wants day separators. All three use the same locale
 * formatters so a message never reads `10:04` in one place and `10:04 AM` in
 * another.
 */

const clockFmt = new Intl.DateTimeFormat(undefined, {
  hour: "2-digit",
  minute: "2-digit",
});

const weekdayFmt = new Intl.DateTimeFormat(undefined, { weekday: "long" });

const dateFmt = new Intl.DateTimeFormat(undefined, {
  month: "short",
  day: "numeric",
});

const fullDateFmt = new Intl.DateTimeFormat(undefined, {
  month: "long",
  day: "numeric",
  year: "numeric",
});

function startOfDay(ts: number): number {
  const date = new Date(ts);
  date.setHours(0, 0, 0, 0);
  return date.getTime();
}

const DAY_MS = 24 * 60 * 60 * 1000;

/** Stable key for grouping messages by calendar day (local time). */
export function dayKey(ts: number): string {
  const date = new Date(ts);
  return `${date.getFullYear()}-${date.getMonth() + 1}-${date.getDate()}`;
}

/** `14:05` — the time shown beside a message bubble. */
export function formatClock(ts: number): string {
  return clockFmt.format(new Date(ts));
}

/** Glanceable age for the conversation list. */
export function formatChatTime(ts: number): string {
  const now = Date.now();
  const diff = now - ts;
  if (diff < 60_000) return "now";
  if (diff < 60 * 60_000) return `${Math.floor(diff / 60_000)}m`;
  if (startOfDay(now) === startOfDay(ts)) return formatClock(ts);
  if (startOfDay(now) - startOfDay(ts) === DAY_MS) return "Yesterday";
  if (diff < 7 * DAY_MS) return weekdayFmt.format(new Date(ts));
  return dateFmt.format(new Date(ts));
}

/** `Today` / `Yesterday` / `Monday` / `March 4, 2025` separator label. */
export function formatDayLabel(ts: number): string {
  const today = startOfDay(Date.now());
  const day = startOfDay(ts);
  if (day === today) return "Today";
  if (today - day === DAY_MS) return "Yesterday";
  if (today - day < 7 * DAY_MS) return weekdayFmt.format(new Date(ts));
  const date = new Date(ts);
  return date.getFullYear() === new Date().getFullYear()
    ? fullDateFmt.format(date).replace(/, \d{4}$/, "")
    : fullDateFmt.format(date);
}

/** True when two timestamps fall on the same local calendar day. */
export function sameDay(a: number, b: number): boolean {
  return dayKey(a) === dayKey(b);
}
