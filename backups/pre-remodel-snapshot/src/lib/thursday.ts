/** Thursday date-check helpers for the Hawkins / Upside-Down sector. */

/** Current local calendar day-of-week name. */
export function dayName(): string {
  return ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"][
    new Date().getDay()
  ];
}

/** Whether the current local calendar day is Thursday. */
export function isThursday(): boolean {
  return new Date().getDay() === 4;
}

/** Local calendar date key, e.g. "2026-10-06". */
export function todayKey(): string {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}
